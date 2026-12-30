// Order operations - the whole order lifecycle as API-owned transactions.
//
// Everything that used to be a database function or trigger lives here instead:
//   createOrder        <- public.create_order()  (was an RPC)
//   setOrderStatus     <- the trg_orders_restore_stock trigger + the admin update
//   expireUnpaidOrders <- public.expire_unpaid_orders() (the abandoned-checkout sweep)
//
// Each function is all-or-nothing: it runs in ONE Postgres transaction (see
// db.withTransaction), so stock is never decremented without an order, an order
// is never cancelled without its stock (when it held any), and a failure half
// way leaves the database exactly as it was.

const db = require('./db');
const rules = require('./order-rules');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
}

// The single photo an order line keeps. It is the picture the customer was
// looking at when they bought, picked the way the product page picks it
// (frontend/src/pages/product/[slug].tsx): the photo tagged to the chosen
// colour, then the hero, then the first gallery photo, then any colour photo.
//
// Only ONE url is snapshotted - the rest of the gallery belongs to the catalogue
// and no order page ever shows it. The fallbacks matter because the hero
// (products.image_url) is optional on create: an admin can add a product with
// gallery photos or colour photos and no hero at all, and the line must still
// carry a picture when that product is later deleted.
function linePhotoUrl(product, selectedOptions = {}, galleryUrls = []) {
  const variants = Array.isArray(product.color_variants) ? product.color_variants : [];
  const options = isPlainObject(selectedOptions) ? selectedOptions : {};
  const swatchPhoto = (variant) =>
    variant && typeof variant === 'object' ? cleanText(variant.image_url) : null;

  const chosen = cleanText(options.color) || cleanText(options.colour);
  if (chosen) {
    const match = variants.find((variant) => {
      const name = cleanText(variant && variant.name);
      return name && name.toLowerCase() === chosen.toLowerCase();
    });
    if (swatchPhoto(match)) return swatchPhoto(match);
  }
  if (cleanText(product.image_url)) return product.image_url;
  if (galleryUrls.length) return galleryUrls[0];
  return swatchPhoto(variants.find((variant) => swatchPhoto(variant)));
}

// Same choice, with the gallery read only when the product row has nothing to
// offer. Runs inside the caller's transaction so it sees the locked product.
async function resolveLinePhoto(client, product, selectedOptions) {
  const fromRow = linePhotoUrl(product, selectedOptions);
  if (fromRow) return fromRow;
  const { rows } = await client.query(
    `select url from public.product_images
      where product_id = $1
      order by is_primary desc, sort_order asc
      limit 1`,
    [product.id]
  );
  return linePhotoUrl(product, selectedOptions, rows.map((row) => row.url));
}

// The colour swatches the product page shows: the name plus its hex, and the
// swatch photo when one was set. Mirrors normalizeColorVariants() on the
// storefront (frontend/src/lib/productColors.ts): duplicate names collapse to
// the first one, and a swatch needs a name to be shown at all.
function swatchList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const swatches = [];
  for (const variant of value) {
    if (!variant || typeof variant !== 'object') continue;
    const name = cleanText(variant.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const swatch = { name };
    const hex = cleanText(variant.hex);
    if (hex) swatch.hex = hex;
    const photo = cleanText(variant.image_url);
    if (photo) swatch.image_url = photo;
    swatches.push(swatch);
  }
  return swatches;
}

// The public product page, frozen onto the order line: every field the
// storefront shows (frontend/src/pages/product/[slug].tsx) and nothing it
// hides - no stock counters, no is_active / is_featured / show_on_homepage
// flags, no reviews. Details the admin left blank are dropped rather than
// stored as nulls, so a snapshot only ever carries what was actually filled in
// ("ignore product info not added"). `imageUrl` is the photo the customer was
// shown, i.e. the one linePhotoUrl() picked.
function lineProductSnapshot(product, imageUrl) {
  const snapshot = {};
  const putText = (key, value) => {
    const text = cleanText(value);
    if (text) snapshot[key] = text;
  };
  const putNumber = (key, value) => {
    const amount = Number(value);
    if (value !== null && value !== undefined && Number.isFinite(amount)) snapshot[key] = amount;
  };

  putText('name', product.name);
  putText('slug', product.slug);
  putText('sku', product.sku);
  putText('brand', product.brand);
  putText('category', product.category_name);
  putText('short_description', product.short_description);
  putText('description', product.description);
  putText('material', product.material);
  putText('size', product.size);
  putText('color', product.color);
  putText('pattern', product.pattern);
  putText('care_instructions', product.care_instructions);
  putText('image_url', imageUrl);
  putNumber('thread_count', product.thread_count);
  putNumber('price', product.price);
  putNumber('compare_at_price', product.compare_at_price);
  putText('currency', product.currency);

  const variants = swatchList(product.color_variants);
  if (variants.length) snapshot.color_variants = variants;

  return snapshot;
}

// The columns a line always writes. `product_snapshot` joins them once the
// column exists - see lineSnapshotColumnReady.
const LINE_COLUMNS = [
  'product_id',
  'quantity',
  'price',
  'selected_options',
  'product_name',
  'product_slug',
  'product_sku',
  'product_brand',
  'product_size',
  'product_color',
  'product_image_url'
];

// The schema lives in one file (supabase/schema.sql) that an operator applies by
// hand - the API's app_api role cannot run DDL - so code can be live for a while
// before the column it wants exists. Probing once per process keeps checkout
// working across that gap: the line is written without its detail snapshot and a
// warning names the file to run, instead of every order failing. Restarting the
// API after applying schema.sql is enough; nothing here is cached across boots.
let lineSnapshotColumn = null;

async function lineSnapshotColumnReady() {
  if (lineSnapshotColumn !== null) return lineSnapshotColumn;
  const rows = await db.query(
    `select 1
       from information_schema.columns
      where table_schema = 'public'
        and table_name = 'order_items'
        and column_name = 'product_snapshot'`
  );
  lineSnapshotColumn = rows.length > 0;
  if (!lineSnapshotColumn) {
    console.warn(
      '[orders] order_items.product_snapshot is missing: run supabase/schema.sql. ' +
        'Order lines are being written without their product detail snapshot until then.'
    );
  }
  return lineSnapshotColumn;
}

// `orders.delivery_address` is the checkout snapshot (full_name / first_name /
// last_name / phone / line1 ... country). Flattened here once so every response
// that carries an order - the admin list, a customer's own history, the order
// checkout just created, a status update - exposes the same `customer_name` and
// `delivery_*` fields and the client never has to dig inside the jsonb.
const ORDER_ADDRESS_COLUMNS = `
    coalesce(
      delivery_address->>'full_name',
      nullif(trim(concat_ws(' ', delivery_address->>'first_name', delivery_address->>'last_name')), '')
    ) as customer_name,
    delivery_address->>'line1'       as delivery_line1,
    delivery_address->>'line2'       as delivery_line2,
    delivery_address->>'city'        as delivery_city,
    delivery_address->>'region'      as delivery_region,
    delivery_address->>'postal_code' as delivery_postal_code,
    delivery_address->>'country'     as delivery_country,
    delivery_address->>'phone'       as delivery_phone`;

// `select *` plus ORDER_ADDRESS_COLUMNS: the shape every order read starts
// from, so the admin list, the customer history and the user-detail history
// cannot drift apart.
const ORDER_SELECT = `select *,${ORDER_ADDRESS_COLUMNS}
  from public.orders`;

// The delivery settings singleton, read inside the caller's transaction so the
// fee an order is priced with is the one in force when the order is written.
async function readDeliverySettings(client) {
  const { rows } = await client.query('select * from public.store_settings where id = 1');
  return rows[0] || null;
}

// Creates an order, its line items, decrements stock and clears the caller's
// cart in one transaction. Prices, totals and status are derived from the
// products table and store settings - never from the request body: the caller
// supplies only product ids, quantities and (optionally) selected options.
async function createOrder(actor, input = {}) {
  if (!actor || !actor.id) throw db.appError(401, 'A valid access token is required');

  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length === 0) throw db.appError(400, 'items must be a non-empty array');
  if (!isPlainObject(input.delivery_address)) {
    throw db.appError(400, 'delivery_address is required');
  }
  const email = cleanText(input.email) || cleanText(actor.email);
  if (!email) throw db.appError(409, 'An email address is required');

  const cleanItems = [];
  for (const item of items) {
    if (!item || typeof item.product_id !== 'string' || !UUID_PATTERN.test(item.product_id)) {
      throw db.appError(400, 'Every item needs a valid product_id');
    }
    const quantity = parseInt(item.quantity, 10);
    if (!Number.isFinite(quantity) || quantity < 1) {
      throw db.appError(400, 'Item quantities must be positive integers');
    }
    cleanItems.push({
      product_id: item.product_id,
      quantity,
      selected_options: isPlainObject(item.selected_options) ? item.selected_options : {}
    });
  }

  return db.withTransaction(async (client) => {
    let currency = null;
    let subtotalCents = 0;
    const lines = [];

    for (const item of cleanItems) {
      // Lock the row: two concurrent orders cannot both pass the stock check
      // and oversell the same product. The category name comes along because
      // the product page shows it and the line snapshots it.
      const { rows } = await client.query(
        `select p.*, c.name as category_name
           from public.products p
           left join public.categories c on c.id = p.category_id
          where p.id = $1
            for update of p`,
        [item.product_id]
      );
      const product = rows[0];
      if (!product) throw db.appError(409, `Product ${item.product_id} is unavailable`);
      if (!product.is_active) throw db.appError(409, `${product.name} is no longer available`);
      if (product.stock_quantity <= 0) throw db.appError(409, `${product.name} is out of stock`);
      if (item.quantity > product.stock_quantity) {
        throw db.appError(409, `Only ${product.stock_quantity} of ${product.name} left in stock`);
      }

      // An order has one currency. Mixing Naira and Dollar lines would make the
      // numeric subtotal meaningless, so reject it inside the transaction even
      // if a product's currency changed while it sat in someone's cart.
      const productCurrency = rules.normalizeOrderCurrency(product.currency);
      if (currency === null) currency = productCurrency;
      else if (currency !== productCurrency) {
        throw db.appError(409, 'All items in one order must use the same currency');
      }

      subtotalCents += toCents(product.price) * item.quantity;
      // The photo the customer was looking at when they bought it (see
      // linePhotoUrl); it is snapshotted in the detail block too.
      const lineImage = await resolveLinePhoto(client, product, item.selected_options);
      lines.push({
        // The line keeps what the product WAS, not just a pointer to it: name,
        // sku, brand, size, colour and photo are copied here so the order stays
        // readable after the product is edited or deleted. `product_snapshot`
        // holds the rest of the public product page (specs, description, care,
        // swatches, category) with the blanks left out.
        product_id: product.id,
        product_name: product.name,
        product_slug: product.slug,
        product_sku: product.sku,
        product_brand: product.brand,
        product_size: product.size,
        product_color: product.color,
        product_image_url: lineImage,
        product_snapshot: lineProductSnapshot(product, lineImage),
        quantity: item.quantity,
        price: product.price,
        selected_options: item.selected_options
      });

      await client.query(
        'update public.products set stock_quantity = stock_quantity - $1, updated_at = now() where id = $2',
        [item.quantity, product.id]
      );
    }

    const orderCurrency = currency || rules.DEFAULT_CURRENCY;
    const settings = await readDeliverySettings(client);
    const totals = rules.orderTotals(subtotalCents / 100, orderCurrency, settings);

    const inserted = await client.query(
      `insert into public.orders (
         user_id, email, phone, status, payment_status, currency, stock_reserved,
         subtotal, tax, delivery_fee, total,
         delivery_address, billing_address, payment_method, notes
       ) values ($1, $2, $3, 'pending', 'pending', $4, true, $5, $6, $7, $8, $9, $10, $11, $12)
       returning *,${ORDER_ADDRESS_COLUMNS}`,
      [
        actor.id,
        email,
        cleanText(input.phone),
        orderCurrency,
        totals.subtotal,
        totals.tax,
        totals.delivery_fee,
        totals.total,
        input.delivery_address,
        isPlainObject(input.billing_address) ? input.billing_address : input.delivery_address,
        cleanText(input.payment_method),
        cleanText(input.notes)
      ]
    );
    const order = inserted.rows[0];

    // The detail snapshot only goes in when its column exists (see
    // lineSnapshotColumnReady); every other column is always written, so a line
    // created in the gap still names, prices and pictures the product.
    const withSnapshot = await lineSnapshotColumnReady();
    for (const line of lines) {
      const columns = withSnapshot ? [...LINE_COLUMNS, 'product_snapshot'] : LINE_COLUMNS;
      const params = [order.id, ...columns.map((column) => line[column])];
      const placeholders = params.map((_, index) => `$${index + 1}`).join(', ');
      await client.query(
        `insert into public.order_items (order_id, ${columns.join(', ')})
         values (${placeholders})`,
        params
      );
    }

    // The whole cart is considered ordered and is cleared last, so a failure
    // above leaves the customer's cart untouched.
    await client.query('delete from public.cart_items where user_id = $1', [actor.id]);

    return order;
  });
}

// Gives the stock of one order back to the catalogue. Summed per product first:
// one order can hold several lines for the same product. Only ever called
// inside the transaction that clears stock_reserved, so each reserved order is
// restocked exactly once and orders that never decremented stock (seeded rows)
// are never touched.
async function restockOrder(client, orderId) {
  await client.query(
    `update public.products p
        set stock_quantity = p.stock_quantity + totals.quantity,
            updated_at = now()
       from (
         select oi.product_id, sum(oi.quantity)::int as quantity
           from public.order_items oi
          where oi.order_id = $1
            and oi.product_id is not null
          group by oi.product_id
       ) totals
      where p.id = totals.product_id`,
    [orderId]
  );
}

// Moves an order through its lifecycle (admin). Cancelling an order that is
// still holding stock gives the stock back in the same transaction that sets
// the status: the row is locked, the transition is checked, the status and
// stock_reserved flag are written together and the units go back - so an order
// can never be cancelled with its stock still out, nor restocked twice (a
// second cancel sees stock_reserved already false).
async function setOrderStatus(orderId, updates = {}) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('select * from public.orders where id = $1 for update', [
      orderId
    ]);
    const order = rows[0];
    if (!order) return null;

    const restock =
      updates.status === 'cancelled' &&
      order.status !== 'cancelled' &&
      order.stock_reserved === true;

    const sets = ['updated_at = now()'];
    const params = [];
    const assign = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (updates.status !== undefined) assign('status', updates.status);
    if (updates.payment_status !== undefined) assign('payment_status', updates.payment_status);
    if (updates.notes !== undefined) assign('notes', updates.notes);
    if (restock) sets.push('stock_reserved = false');

    params.push(orderId);
    const { rows: updated } = await client.query(
      `update public.orders set ${sets.join(', ')} where id = $${params.length}
       returning *,${ORDER_ADDRESS_COLUMNS}`,
      params
    );

    if (restock) await restockOrder(client, orderId);
    return updated[0];
  });
}

// Releases the stock held by abandoned checkouts. createOrder() reserves stock
// before any money moves, so an order nobody ever pays would keep its items out
// of the catalogue: after the payment window (never less than 60 minutes) an
// unpaid order that reserved stock is cancelled and the units go back. A paid,
// refunded, shipped or delivered order is never cancelled, and neither is a
// legacy order that never decremented stock (stock_reserved false).
async function expireUnpaidOrders(minutes) {
  const requested = parseInt(minutes, 10);
  const window = Math.max(60, Number.isFinite(requested) && requested > 0 ? requested : 120);

  return db.withTransaction(async (client) => {
    // FOR UPDATE SKIP LOCKED: an order a customer is paying for right now is
    // locked by beginPayment()'s transaction and is simply left for the next
    // sweep instead of blocking this one.
    const { rows: expired } = await client.query(
      `select id from public.orders
        where status = 'pending'
          and payment_status in ('pending', 'failed')
          and stock_reserved
          and created_at < now() - make_interval(mins => $1)
        for update skip locked`,
      [window]
    );
    const ids = expired.map((row) => row.id);
    if (ids.length === 0) return { status: 'ok', expired: 0, minutes: window };

    await client.query(
      `update public.products p
          set stock_quantity = p.stock_quantity + totals.quantity,
              updated_at = now()
         from (
           select oi.product_id, sum(oi.quantity)::int as quantity
             from public.order_items oi
            where oi.order_id = any($1::uuid[])
              and oi.product_id is not null
            group by oi.product_id
         ) totals
        where p.id = totals.product_id`,
      [ids]
    );
    await client.query(
      `update public.orders
          set status = 'cancelled', stock_reserved = false, updated_at = now()
        where id = any($1::uuid[])`,
      [ids]
    );
    return { status: 'ok', expired: ids.length, minutes: window };
  });
}

// ---------------------------------------------------------------------------
// Order reads
// ---------------------------------------------------------------------------
// These replace the PostgREST embeds the routes used to rely on
// (`select=*, order_items(*, products(*))`). The response shapes are identical:
// each order carries `order_items`, and each item carries its `products` object.
// Every item also carries `product_snapshot`: the public product page as it was
// when the order was placed (see lineProductSnapshot), which is what the order
// pages render - a later rename, reprice or spec edit does not rewrite history.
// When the product row is gone (deleted after the order was placed) `products`
// is built from that snapshot instead of being null, so order history keeps the
// name, photo, price and specs the customer actually bought.
// `deleted: true` marks the reference as dead - Shopify's `productExists` flag.

const PRODUCT_FULL = 'to_jsonb(p)';
// What the admin order list needs per item: enough to name and picture the
// product without shipping the whole row (description, colour variants, ...).
const PRODUCT_BRIEF =
  "jsonb_build_object('id', p.id, 'name', p.name, 'slug', p.slug, 'image_url', p.image_url)";

// The product shape for an order line whose product row is gone: the snapshot
// the line took at checkout (the whole public product page, see
// lineProductSnapshot), over the individual columns a line always had - those
// still name, picture and size lines written before the snapshot column existed.
// Price and the `deleted` flag come last so the price that was actually charged
// wins over the catalogue price the snapshot recorded. Built here in JS rather
// than in SQL so order reads never reference a column that may not exist yet
// (the schema is applied by hand: see lineSnapshotColumnReady).
function historicProduct(item) {
  if (!item || !cleanText(item.product_name)) return null;
  const columns = {};
  const put = (key, value) => {
    const text = cleanText(value);
    if (text) columns[key] = text;
  };
  put('name', item.product_name);
  put('slug', item.product_slug);
  put('sku', item.product_sku);
  put('brand', item.product_brand);
  put('size', item.product_size);
  put('color', item.product_color);
  put('image_url', item.product_image_url);
  const snapshot = isPlainObject(item.product_snapshot) ? item.product_snapshot : {};
  return { ...columns, ...snapshot, id: null, price: item.price, deleted: true };
}

// Attaches `order_items` (each with its product) to plain order rows.
async function attachOrderItems(orders, productShape = PRODUCT_FULL) {
  const list = Array.isArray(orders) ? orders : [];
  if (list.length === 0) return list;
  const items = await db.query(
    `select oi.*,
            case when p.id is not null then ${productShape} end as products
       from public.order_items oi
       left join public.products p on p.id = oi.product_id
      where oi.order_id = any($1::uuid[])
      order by oi.created_at, oi.id`,
    [list.map((order) => order.id)]
  );
  const byOrder = new Map();
  for (const item of items) {
    // The product row is gone (deleted after the order): answer with the line's
    // own snapshot instead of null.
    if (!item.products) item.products = historicProduct(item);
    if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
    byOrder.get(item.order_id).push(item);
  }
  return list.map((order) => ({ ...order, order_items: byOrder.get(order.id) || [] }));
}

// Orders for one customer, newest first, with items and full product rows.
// Used by GET /api/orders, GET /api/orders/:userId and the admin user detail,
// so it selects the same flattened address columns as the admin list.
async function listOrdersForUser(userId, { productShape = PRODUCT_FULL } = {}) {
  const orders = await db.query(`${ORDER_SELECT} where user_id = $1 order by created_at desc`, [
    userId
  ]);
  return attachOrderItems(orders, productShape);
}

// Every order, newest first, for the admin list (optional status filter and
// row limit), with items and the brief product shape the panel shows.
async function listAllOrders({ status, limit } = {}) {
  const params = [];
  let sql = ORDER_SELECT;
  if (typeof status === 'string' && status.trim()) {
    params.push(status.trim());
    sql += ` where status = $${params.length}`;
  }
  sql += ' order by created_at desc';
  if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
    params.push(Math.trunc(Number(limit)));
    sql += ` limit $${params.length}`;
  }
  const orders = await db.query(sql, params);
  return attachOrderItems(orders, PRODUCT_BRIEF);
}

// The order a payment reference belongs to, for POST /api/payments/verify: the
// caller's own order, or any order when the caller is an admin (the same rule
// the orders_select RLS policy enforced when queries ran as the caller).
async function getOrderForVerify(actor, { orderId, reference }) {
  const params = [actor.id, Boolean(actor.isAdmin)];
  let sql = `select id, total, currency, status, payment_status, payment_references, paid_at
               from public.orders
              where (user_id = $1 or $2::boolean)`;
  if (orderId) {
    params.push(orderId);
    sql += ` and id = $${params.length}`;
  } else {
    params.push(reference);
    sql += ` and payment_references @> array[$${params.length}::text]`;
  }
  sql += ' limit 1';
  const rows = await db.query(sql, params);
  return rows[0] || null;
}

module.exports = {
  createOrder,
  linePhotoUrl,
  resolveLinePhoto,
  lineProductSnapshot,
  swatchList,
  historicProduct,
  lineSnapshotColumnReady,
  LINE_COLUMNS,
  setOrderStatus,
  expireUnpaidOrders,
  listOrdersForUser,
  listAllOrders,
  getOrderForVerify,
  attachOrderItems,
  ORDER_ADDRESS_COLUMNS,
  ORDER_SELECT,
  PRODUCT_BRIEF,
  PRODUCT_FULL
};

