// Cart operations. The cart is always the caller's own rows (no user_id
// parameter is accepted from a request), and every mutation is one transaction
// that locks the product row before it checks stock, so a cart can never hold
// more units than the catalogue has.

const db = require('./db');
const rules = require('./order-rules');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Cart rows with their product embedded (the same shape PostgREST's
// `cart_items.select('*, products (*)')` returned).
async function cartWithProducts(userId) {
  return db.query(
    `select ci.*, to_jsonb(p) as products
       from public.cart_items ci
       left join public.products p on p.id = ci.product_id
      where ci.user_id = $1
      order by ci.created_at`,
    [userId]
  );
}

// Quote for the cart: the subtotal of the caller's rows plus the store's own
// delivery-fee/tax rules (order-rules.js), so the checkout page shows exactly
// what createOrder() will charge and no total is ever computed in the browser.
async function cartTotals(userId) {
  const rows = await db.query(
    `select ci.quantity, p.price, p.currency
       from public.cart_items ci
       join public.products p on p.id = ci.product_id
      where ci.user_id = $1`,
    [userId]
  );

  const currencies = Array.from(
    new Set(rows.map((row) => rules.normalizeOrderCurrency(row.currency)))
  );
  if (currencies.length > 1) {
    throw db.appError(
      409,
      'Your cart has items in more than one currency. Remove items until all use the same currency before checking out.'
    );
  }
  const currency = currencies[0] || rules.DEFAULT_CURRENCY;
  const subtotalCents = rows.reduce((sum, row) => {
    const price = Number(row.price);
    return Number.isFinite(price) ? sum + Math.round(price * 100) * row.quantity : sum;
  }, 0);

  const settings = (await db.query('select * from public.store_settings where id = 1'))[0] || null;
  return { currency, totals: rules.orderTotals(subtotalCents / 100, currency, settings) };
}

// A cart that cannot be fulfilled should never exist: this is checked while
// shopping, so a customer finds out about a shortage before they pay.
function stockProblem(product, requested) {
  if (!product.is_active) return `${product.name} is no longer available`;
  if (requested > product.stock_quantity) {
    return product.stock_quantity > 0
      ? `Only ${product.stock_quantity} of ${product.name} left in stock`
      : `${product.name} is out of stock`;
  }
  return null;
}

// Adds units of one product to the caller's cart, merging into the row that
// already holds it. The product row is locked first, so the stock check covers
// the merged quantity and two simultaneous adds cannot exceed it.
async function addToCart(userId, input = {}) {
  const productId = input.product_id;
  if (typeof productId !== 'string' || !UUID_PATTERN.test(productId)) {
    throw db.appError(400, 'product_id must be a product UUID');
  }
  const parsed = parseInt(input.quantity, 10);
  const amount = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  const options =
    input.selected_options &&
    typeof input.selected_options === 'object' &&
    !Array.isArray(input.selected_options)
      ? input.selected_options
      : null;

  return db.withTransaction(async (client) => {
    const { rows: products } = await client.query(
      'select name, stock_quantity, is_active, currency from public.products where id = $1 for update',
      [productId]
    );
    const product = products[0];
    if (!product) throw db.appError(404, 'Product not found');

    // One cart, one currency: adding a Dollar product to a Naira cart (or vice
    // versa) would make the subtotal meaningless.
    const { rows: cartCurrencies } = await client.query(
      `select distinct p.currency
         from public.cart_items ci
         join public.products p on p.id = ci.product_id
        where ci.user_id = $1`,
      [userId]
    );
    const existingCurrencies = Array.from(
      new Set(cartCurrencies.map((row) => rules.normalizeOrderCurrency(row.currency)))
    );
    if (existingCurrencies.length > 1) {
      throw db.appError(
        409,
        'Your cart has items in more than one currency. Remove items until all use the same currency.'
      );
    }
    if (existingCurrencies.length === 1) {
      const existing = existingCurrencies[0];
      const incoming = rules.normalizeOrderCurrency(product.currency);
      if (existing !== incoming) {
        throw db.appError(
          409,
          `Your cart is in ${rules.currencyLabel(existing)}. Remove those items before adding a ${rules.currencyLabel(incoming)} product.`
        );
      }
    }

    const { rows: existingRows } = await client.query(
      'select id, quantity from public.cart_items where user_id = $1 and product_id = $2 for update',
      [userId, productId]
    );
    const existingRow = existingRows[0];
    const requested = (existingRow ? existingRow.quantity : 0) + amount;
    const problem = stockProblem(product, existingRow ? requested : amount);
    if (problem) throw db.appError(409, problem);

    if (existingRow) {
      const { rows: updated } = await client.query(
        'update public.cart_items set quantity = $1, updated_at = now() where id = $2 returning *',
        [requested, existingRow.id]
      );
      return { created: false, item: updated[0] };
    }

    const { rows: inserted } = await client.query(
      `insert into public.cart_items (user_id, product_id, quantity, selected_options)
       values ($1, $2, $3, $4)
       returning *`,
      [userId, productId, amount, options]
    );
    return { created: true, item: inserted[0] };
  });
}

// Sets the quantity of one of the caller's own cart rows. Returns
// { status: 'not_found' } when the row is not theirs (a foreign id is simply
// "not found" rather than a permission error).
async function updateCartItem(userId, itemId, rawQuantity) {
  if (typeof itemId !== 'string' || !UUID_PATTERN.test(itemId)) return { status: 'not_found' };
  const quantity = parseInt(rawQuantity, 10);
  if (!Number.isFinite(quantity) || quantity < 1) {
    throw db.appError(400, 'quantity must be a positive integer');
  }

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      'select id, product_id from public.cart_items where id = $1 and user_id = $2 for update',
      [itemId, userId]
    );
    const item = rows[0];
    if (!item) return { status: 'not_found' };

    const { rows: products } = await client.query(
      'select name, stock_quantity, is_active from public.products where id = $1 for update',
      [item.product_id]
    );
    const product = products[0];
    if (!product) throw db.appError(404, 'Product not found');
    const problem = stockProblem(product, quantity);
    if (problem) throw db.appError(409, problem);

    const { rows: updated } = await client.query(
      'update public.cart_items set quantity = $1, updated_at = now() where id = $2 returning *',
      [quantity, item.id]
    );
    return { status: 'ok', item: updated[0] };
  });
}

async function removeCartItem(userId, itemId) {
  if (typeof itemId !== 'string' || !UUID_PATTERN.test(itemId)) return;
  await db.query('delete from public.cart_items where id = $1 and user_id = $2', [itemId, userId]);
}

module.exports = {
  cartWithProducts,
  cartTotals,
  addToCart,
  updateCartItem,
  removeCartItem
};
