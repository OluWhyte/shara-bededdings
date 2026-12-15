require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3001;

const SUPABASE_URL = process.env.SUPABASE_URL;
// Publishable key only. It identifies the project and grants nothing beyond
// what RLS allows the `anon` role - which is public catalogue reads only.
// No service_role key is used anywhere in this file, so no query can bypass RLS.
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error(
    'Missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY. Set them in .env locally, ' +
      'or in the Vercel project environment variables when deployed.'
  );
}

const CLIENT_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
};

// Anonymous client: runs every query as the `anon` Postgres role. Only the
// "to anon" RLS policies apply, so it can read the catalogue and nothing else.
// Also used to validate access tokens against Supabase Auth.
const anonClient = createClient(SUPABASE_URL, SUPABASE_KEY, CLIENT_OPTIONS);

// Client scoped to one caller. PostgREST receives that user's own JWT, so
// auth.uid() and public.is_admin() evaluate for that user and RLS decides
// every row. The API never gains privileges the caller does not have.
function clientFor(token) {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    ...CLIENT_OPTIONS,
    global: { headers: { Authorization: `Bearer ${token}` } }
  });
}

// Vercel serverless functions reject any request body over 4.5 MB before the
// function even runs, so the multipart limit stays under that. Bigger images
// should be downscaled in the browser or uploaded straight to Supabase Storage
// with the admin's own JWT (the storage policies already allow that).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 }
});

// ---------------------------------------------------------------------------
// Shared request helpers
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

// Builds a safe PostgREST `ilike` value from free text. The term is
// interpolated between two filters inside an `or=(...)` expression, where a raw
// comma, parenthesis, quote or percent sign would either break the filter
// (HTTP 500) or change its meaning. Those characters are stripped and the
// result is double-quoted, which PostgREST accepts for values containing
// operator punctuation.
function ilikeValue(term) {
  if (term === undefined || term === null) return null;
  const cleaned = String(term)
    .slice(0, 100)
    .replace(/[%_\\",():*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return `"%${cleaned}%"`;
}

// Sends a safe error response. The real error is logged server-side; the client
// gets a stable message instead of raw Postgres/PostgREST text (which can leak
// table names, constraint names and SQL fragments). Error code 'P0001' is what
// the SQL functions raise on purpose, so its message is user-facing and passed
// through as-is.
function fail(res, error, fallback = 'Something went wrong. Please try again.') {
  const code = error && error.code;
  console.error(
    'API error:',
    (error && error.message) || error,
    code ? `(code ${code})` : ''
  );
  if (res.headersSent) return;
  if (code === 'P0001') {
    return res.status(409).json({ error: error.message });
  }
  if (code === '23505') {
    return res.status(409).json({ error: 'That value is already in use.' });
  }
  if (code === '23503') {
    return res.status(400).json({ error: 'A referenced record does not exist.' });
  }
  if (code === '22P02') {
    return res.status(400).json({ error: 'Invalid input format.' });
  }
  return res.status(500).json({ error: fallback });
}

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// ---------------------------------------------------------------------------
// Authentication helpers
// ---------------------------------------------------------------------------

function readBearerToken(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

// Verifies the JWT with Supabase Auth. Returns { caller, invalid } so callers
// can tell "no token" apart from "bad token".
async function resolveCaller(req) {
  const token = readBearerToken(req);
  if (!token) return { caller: null, invalid: false };

  const { data, error } = await anonClient.auth.getUser(token);
  if (error || !data || !data.user) return { caller: null, invalid: true };

  return { caller: { token, user: data.user }, invalid: false };
}

// Public endpoints: works with or without a token. A logged-in admin gets a
// client that can also see inactive products; everyone else is plain anon.
async function optionalAuth(req, res, next) {
  try {
    const { caller, invalid } = await resolveCaller(req);
    if (invalid) {
      return res.status(401).json({ error: 'Invalid or expired access token' });
    }
    req.caller = caller;
    req.db = caller ? clientFor(caller.token) : anonClient;
    next();
  } catch (error) {
    next(error);
  }
}

async function requireAuth(req, res, next) {
  try {
    const { caller } = await resolveCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'A valid access token is required' });
    }
    req.caller = caller;
    req.db = clientFor(caller.token);
    next();
  } catch (error) {
    next(error);
  }
}

// Admin gate. The role lives in app_metadata, which only Supabase Auth can
// write, so a user cannot promote themselves. This is the API-level check
// (clear 403s); RLS enforces the same rule at the database level.
async function requireAdmin(req, res, next) {
  try {
    const { caller } = await resolveCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'A valid access token is required' });
    }
    const role = caller.user.app_metadata && caller.user.app_metadata.role;
    if (role !== 'admin') {
      return res.status(403).json({ error: 'Administrator privileges required' });
    }
    req.caller = caller;
    req.db = clientFor(caller.token);
    next();
  } catch (error) {
    next(error);
  }
}

// Service index. The API has no HTML front door on purpose: the storefront is a
// separate deployment, so hitting the bare host would otherwise show Express's
// "Cannot GET /". This lists the routes instead.
app.get('/', (req, res) => {
  res.json({
    service: 'Shara Beddings API',
    status: 'ok',
    storefront: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    endpoints: {
      public: [
        'GET /api/health',
        'GET /api/categories',
        'GET /api/products',
        'GET /api/products/:slug',
        'GET /api/products/:productId/reviews',
        'GET /api/size-guide',
        'GET /api/material-info'
      ],
      signedIn: [
        'GET /api/me',
        'PUT /api/me',
        'GET /api/cart',
        'GET /api/cart/totals',
        'POST /api/cart',
        'PATCH /api/cart/:item_id',
        'DELETE /api/cart/:item_id',
        'POST /api/orders',
        'GET /api/orders',
        'GET /api/orders/:userId',
        'POST /api/reviews'
      ],
      admin: [
        'GET /api/admin/products',
        'POST /api/admin/products',
        'PUT /api/admin/products/:id',
        'DELETE /api/admin/products/:id',
        'GET /api/admin/orders',
        'PUT /api/admin/orders/:id/status',
        'DELETE /api/admin/products/:id/images/:imageId'
      ]
    },
    auth: 'Send "Authorization: Bearer <supabase access token>" for signedIn and admin routes.',
    docs: 'README.md'
  });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------
// Public catalogue (anon-readable). These are the only routes that work
// without a login, and RLS limits them to active products.
// ---------------------------------------------------------------------------

// Categories
app.get('/api/categories', optionalAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('categories')
      .select('*')
      .order('sort_order');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Collapses review rows into one average + count per product. Review scores are
// integers, but the displayed summary is the mean rounded to one decimal.
function summarizeRatings(rows) {
  const stats = new Map();
  for (const row of rows || []) {
    if (!row || !row.product_id) continue;
    const rating = Number(row.rating);
    if (!Number.isFinite(rating)) continue;
    const current = stats.get(row.product_id) || { total: 0, count: 0 };
    current.total += rating;
    current.count += 1;
    stats.set(row.product_id, current);
  }

  const summary = {};
  for (const [productId, { total, count }] of stats) {
    summary[productId] = {
      average_rating: Math.round((total / count) * 10) / 10,
      review_count: count
    };
  }
  return summary;
}

// Adds catalogue ratings without changing the stored product rows. One query
// covers every product on the page, so the storefront never makes an N+1 burst
// of review requests.
async function attachProductRatings(db, products) {
  const list = Array.isArray(products) ? products : [];
  const ids = list.map((product) => product && product.id).filter(Boolean);
  if (ids.length === 0) return list;

  const { data, error } = await db
    .from('reviews')
    .select('product_id, rating')
    .in('product_id', ids);
  if (error) throw error;

  const ratings = summarizeRatings(data);
  return list.map((product) => {
    const rating = ratings[product.id];
    return {
      ...product,
      average_rating: rating ? rating.average_rating : null,
      review_count: rating ? rating.review_count : 0
    };
  });
}

// Products list
app.get('/api/products', optionalAuth, async (req, res) => {
  try {
    let query = req.db.from('products').select('*, categories (name, slug)');

    if (req.query.category) {
      // Accept either a category uuid or a slug.
      const isUuid = /^[0-9a-f-]{36}$/i.test(req.query.category);
      if (isUuid) {
        query = query.eq('category_id', req.query.category);
      } else {
        const { data: category, error: categoryError } = await req.db
          .from('categories')
          .select('id')
          .eq('slug', req.query.category)
          .maybeSingle();
        if (categoryError) throw categoryError;
        if (!category) return res.json([]);
        query = query.eq('category_id', category.id);
      }
    }

    if (req.query.search) {
      const pattern = ilikeValue(req.query.search);
      if (pattern) {
        query = query.or(`name.ilike.${pattern},description.ilike.${pattern}`);
      }
    }
    if (req.query.featured === 'true') query = query.eq('is_featured', true);

    if (req.query.limit) {
      const limit = parseInt(req.query.limit, 10);
      if (Number.isFinite(limit) && limit > 0) query = query.limit(limit);
    }

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(await attachProductRatings(req.db, data || []));
  } catch (error) {
    fail(res, error);
  }
});

// Product detail
app.get('/api/products/:slug', optionalAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*)')
      .eq('slug', req.params.slug)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Product not found' });
    const [product] = await attachProductRatings(req.db, [data]);
    res.json(product);
  } catch (error) {
    fail(res, error);
  }
});

// Size guide
app.get('/api/size-guide', optionalAuth, async (req, res) => {
  try {
    let query = req.db.from('size_guide').select('*');
    if (req.query.category) {
      query = query.eq('product_category', req.query.category);
    }
    const { data, error } = await query.order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Material info
app.get('/api/material-info', optionalAuth, async (req, res) => {
  try {
    let query = req.db.from('material_info').select('*');
    if (req.query.material) {
      query = query.eq('material_name', req.query.material);
    }
    const { data, error } = await query.order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// ---------------------------------------------------------------------------
// Signed-in user endpoints (user privilege). Every query is scoped to the
// caller; RLS independently rejects anything else, so cart/order rows can
// never leak between users even if this code had a bug.
// ---------------------------------------------------------------------------

// Current profile
app.get('/api/me', requireAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('profiles')
      .select('*')
      .eq('id', req.caller.user.id)
      .maybeSingle();
    if (error) throw error;
    res.json({
      id: req.caller.user.id,
      email: req.caller.user.email,
      role: (req.caller.user.app_metadata || {}).role || 'customer',
      profile: data || null
    });
  } catch (error) {
    fail(res, error);
  }
});

// Update own profile
app.put('/api/me', requireAuth, async (req, res) => {
  try {
    const updates = {};
    if (typeof req.body.full_name === 'string') updates.full_name = req.body.full_name;
    if (typeof req.body.phone === 'string') updates.phone = req.body.phone;
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    const { data, error } = await req.db
      .from('profiles')
      .update(updates)
      .eq('id', req.caller.user.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    res.json(data);
  } catch (error) {
    fail(res, error);
  }
});

// Cart - always the caller's own rows, no user_id parameter accepted.
//
// A cart that cannot be fulfilled should never exist: capping here means a
// customer finds out about a shortage while shopping, not after they have paid.
async function cartStockProblem(db, productId, requested) {
  const { data, error } = await db
    .from('products')
    .select('name, stock_quantity, is_active')
    .eq('id', productId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { status: 404, error: 'Product not found' };
  if (!data.is_active) {
    return { status: 409, error: `${data.name} is no longer available` };
  }
  if (requested > data.stock_quantity) {
    return {
      status: 409,
      error:
        data.stock_quantity > 0
          ? `Only ${data.stock_quantity} of ${data.name} left in stock`
          : `${data.name} is out of stock`
    };
  }
  return null;
}

app.get('/api/cart', requireAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('cart_items')
      .select('*, products (*)')
      .eq('user_id', req.caller.user.id)
      .order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Quote for the cart: the subtotal of the caller's rows plus the database's own
// shipping/tax rules, so the checkout page shows exactly what create_order will
// charge and no total is ever computed in the browser.
app.get('/api/cart/totals', requireAuth, async (req, res) => {
  try {
    const { data: rows, error } = await req.db
      .from('cart_items')
      .select('quantity, products (price)')
      .eq('user_id', req.caller.user.id);
    if (error) throw error;

    const subtotal = (rows || []).reduce((sum, row) => {
      const price = Number(row.products && row.products.price);
      return Number.isFinite(price) ? sum + price * row.quantity : sum;
    }, 0);

    const { data: totals, error: totalsError } = await req.db.rpc('order_totals', {
      p_subtotal: subtotal
    });
    if (totalsError) throw totalsError;
    res.json(totals);
  } catch (error) {
    fail(res, error);
  }
});

app.post('/api/cart', requireAuth, async (req, res) => {
  try {
    const { product_id, quantity, selected_options } = req.body || {};
    if (!isUuid(product_id)) {
      return res.status(400).json({ error: 'product_id must be a product UUID' });
    }
    const userId = req.caller.user.id;
    const parsed = parseInt(quantity, 10);
    const amount = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    const options =
      selected_options && typeof selected_options === 'object' ? selected_options : null;

    // Match on product AND user: two customers buying the same product must
    // never share a cart row.
    const { data: existing, error: lookupError } = await req.db
      .from('cart_items')
      .select('id, quantity')
      .eq('product_id', product_id)
      .eq('user_id', userId)
      .maybeSingle();
    if (lookupError) throw lookupError;

    if (existing) {
      const problem = await cartStockProblem(req.db, product_id, existing.quantity + amount);
      if (problem) return res.status(problem.status).json({ error: problem.error });

      const { data, error } = await req.db
        .from('cart_items')
        .update({ quantity: existing.quantity + amount })
        .eq('id', existing.id)
        .select()
        .maybeSingle();
      if (error) throw error;
      return res.json(data);
    }

    const problem = await cartStockProblem(req.db, product_id, amount);
    if (problem) return res.status(problem.status).json({ error: problem.error });

    const { data, error } = await req.db
      .from('cart_items')
      .insert({
        product_id,
        quantity: amount,
        selected_options: options,
        user_id: userId
      })
      .select()
      .maybeSingle();

    // Two simultaneous adds for the same product: the unique index on
    // (user_id, product_id) lets one insert win and rejects the other with
    // 23505. Merge into the row that won instead of surfacing an error.
    if (error && error.code === '23505') {
      const { data: winner, error: winnerError } = await req.db
        .from('cart_items')
        .select('id, quantity')
        .eq('product_id', product_id)
        .eq('user_id', userId)
        .maybeSingle();
      if (winnerError) throw winnerError;
      if (winner) {
        const merged = winner.quantity + amount;
        const raceProblem = await cartStockProblem(req.db, product_id, merged);
        if (raceProblem) {
          return res.status(raceProblem.status).json({ error: raceProblem.error });
        }
        const { data: mergedRow, error: mergeError } = await req.db
          .from('cart_items')
          .update({ quantity: merged })
          .eq('id', winner.id)
          .select()
          .maybeSingle();
        if (mergeError) throw mergeError;
        return res.json(mergedRow);
      }
    }
    if (error) throw error;
    res.status(201).json(data);
  } catch (error) {
    fail(res, error);
  }
});

app.patch('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.item_id)) {
      return res.status(404).json({ error: 'Cart item not found' });
    }
    const quantity = parseInt(req.body.quantity, 10);
    if (!Number.isFinite(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'quantity must be a positive integer' });
    }

    // The row is scoped to the caller, so another customer's item id is simply
    // "not found" rather than a permission error.
    const { data: item, error: itemError } = await req.db
      .from('cart_items')
      .select('id, product_id')
      .eq('id', req.params.item_id)
      .eq('user_id', req.caller.user.id)
      .maybeSingle();
    if (itemError) throw itemError;
    if (!item) return res.status(404).json({ error: 'Cart item not found' });

    const problem = await cartStockProblem(req.db, item.product_id, quantity);
    if (problem) return res.status(problem.status).json({ error: problem.error });

    const { data, error } = await req.db
      .from('cart_items')
      .update({ quantity })
      .eq('id', item.id)
      .eq('user_id', req.caller.user.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Cart item not found' });
    res.json(data);
  } catch (error) {
    fail(res, error);
  }
});

app.delete('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.item_id)) {
      return res.status(404).json({ error: 'Cart item not found' });
    }
    const { error } = await req.db
      .from('cart_items')
      .delete()
      .eq('id', req.params.item_id)
      .eq('user_id', req.caller.user.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
});
// Orders
// Order creation happens inside public.create_order() (supabase/schema.sql):
// one transaction that prices every line from the products table, locks and
// checks stock, decrements it, writes the order and its items and clears the
// cart. Tax and shipping come from the database's own rules, never from the
// request body, and direct INSERT on orders/order_items is revoked.
app.post('/api/orders', requireAuth, async (req, res) => {
  try {
    const { items, shipping_address, billing_address, email, phone, payment_method, notes } =
      req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }
    if (
      !shipping_address ||
      typeof shipping_address !== 'object' ||
      Array.isArray(shipping_address)
    ) {
      return res.status(400).json({ error: 'shipping_address is required' });
    }

    const cleanItems = [];
    for (const item of items) {
      if (!item || !isUuid(item.product_id)) {
        return res.status(400).json({ error: 'Every item needs a valid product_id' });
      }
      const quantity = parseInt(item.quantity, 10);
      if (!Number.isFinite(quantity) || quantity < 1) {
        return res.status(400).json({ error: 'Item quantities must be positive integers' });
      }
      cleanItems.push({
        product_id: item.product_id,
        quantity,
        selected_options:
          item.selected_options && typeof item.selected_options === 'object'
            ? item.selected_options
            : null
      });
    }

    const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

    const { data, error } = await req.db.rpc('create_order', {
      p_items: cleanItems,
      p_shipping_address: shipping_address,
      p_billing_address:
        billing_address && typeof billing_address === 'object' ? billing_address : null,
      p_email: text(email),
      p_phone: text(phone),
      p_payment_method: text(payment_method),
      p_notes: text(notes)
    });
    if (error) throw error;

    res.status(201).json({ success: true, order: data });
  } catch (error) {
    fail(res, error, 'The order could not be placed.');
  }
});

// Orders for the caller. Admin may read any user's orders.
app.get('/api/orders/:userId', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.userId)) {
      return res.status(400).json({ error: 'userId must be a UUID' });
    }
    const role = (req.caller.user.app_metadata || {}).role;
    if (req.params.userId !== req.caller.user.id && role !== 'admin') {
      return res.status(403).json({ error: 'You can only read your own orders' });
    }
    const { data, error } = await req.db
      .from('orders')
      .select('*, order_items (*, products (*))')
      .eq('user_id', req.params.userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Own orders, no id needed
app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('orders')
      .select('*, order_items (*, products (*))')
      .eq('user_id', req.caller.user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Create a review as the caller
app.post('/api/reviews', requireAuth, async (req, res) => {
  try {
    const { product_id, rating, title, review_text } = req.body || {};
    const parsedRating = parseInt(rating, 10);
    if (!isUuid(product_id)) {
      return res.status(400).json({ error: 'product_id must be a product UUID' });
    }
    if (!Number.isFinite(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return res.status(400).json({ error: 'rating must be between 1 and 5' });
    }
    // review_text is NOT NULL in the database; validate here so a missing body
    // is a 400 with a clear message instead of a 500 from Postgres.
    const bodyText = typeof review_text === 'string' ? review_text.trim() : '';
    if (!bodyText) {
      return res.status(400).json({ error: 'review_text is required' });
    }
    if (bodyText.length > 2000) {
      return res.status(400).json({ error: 'review_text must be 2000 characters or fewer' });
    }
    const cleanTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 150) : null;

    // reviewer_name and verified_purchase are derived server-side: the name from
    // the caller's token and the badge by the trg_reviews_server_fields trigger
    // from their delivered orders. Neither is trusted from the request body.
    // Never derive the public display name from the user's email address.
    const metadata = req.caller.user.user_metadata || {};
    const reviewerName = metadata.full_name || metadata.name || 'Customer';

    const { data, error } = await req.db
      .from('reviews')
      .insert({
        product_id,
        user_id: req.caller.user.id,
        rating: parsedRating,
        title: cleanTitle,
        review_text: bodyText,
        reviewer_name: String(reviewerName).slice(0, 120),
        verified_purchase: false
      })
      .select()
      .maybeSingle();
    if (error) throw error;
    res.status(201).json(data);
  } catch (error) {
    fail(res, error);
  }
});


app.get('/api/products/:productId/reviews', optionalAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.productId)) {
      return res.status(400).json({ error: 'productId must be a UUID' });
    }
    const { data, error } = await req.db
      .from('reviews')
      .select('id, product_id, rating, title, review_text, verified_purchase, reviewer_name, created_at')
      .eq('product_id', req.params.productId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// ---------------------------------------------------------------------------
// Admin endpoints (admin privilege).
// requireAdmin blocks non-admins with 403; the database enforces the same rule
// through the is_admin() RLS policies. Removing the middleware would still not
// let a customer write, which is the point.
// ---------------------------------------------------------------------------

const PRODUCT_FIELDS = [
  'name', 'slug', 'category_id', 'brand', 'sku', 'description',
  'short_description', 'material', 'thread_count', 'size', 'color',
  'pattern', 'price', 'compare_at_price', 'stock_quantity',
  'low_stock_threshold', 'is_active', 'is_featured', 'care_instructions',
  'image_url'
];
const DECIMAL_FIELDS = ['price', 'compare_at_price'];
const INTEGER_FIELDS = ['thread_count', 'stock_quantity', 'low_stock_threshold'];
const BOOLEAN_FIELDS = ['is_active', 'is_featured'];
const REQUIRED_ON_CREATE = ['name', 'slug', 'brand', 'description', 'size', 'color', 'price'];

// Builds an update/insert payload from the keys that were actually supplied,
// so a PATCH-style request never nulls out fields the admin did not send.
function parseProductPayload(body) {
  const payload = {};

  for (const field of PRODUCT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const raw = body[field];
    if (raw === undefined) continue;

    if (BOOLEAN_FIELDS.includes(field)) {
      payload[field] = raw === true || raw === 'true' || raw === '1' || raw === 1;
      continue;
    }

    if (DECIMAL_FIELDS.includes(field) || INTEGER_FIELDS.includes(field)) {
      if (raw === '' || raw === null) {
        payload[field] = null;
        continue;
      }
      const numeric = Number(raw);
      if (!Number.isFinite(numeric)) {
        return { error: `${field} must be a number` };
      }
      if (numeric < 0) {
        return { error: `${field} cannot be negative` };
      }
      payload[field] = INTEGER_FIELDS.includes(field) ? Math.trunc(numeric) : numeric;
      continue;
    }

    payload[field] = raw === '' ? null : raw;
  }

  return { payload };
}

function sanitizeFileName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '-').slice(-80);
}

// Uploads with the admin's own JWT. Storage RLS checks is_admin(), so this
// works without the service_role key that used to be required here.
async function uploadProductImage(db, file, slug) {
  const base = String(slug || 'product')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-');
  const path = `${base}/${Date.now()}-${sanitizeFileName(file.originalname || 'image')}`;

  const { data, error } = await db.storage
    .from('product-images')
    .upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
  if (error) throw error;

  const { data: urlData } = db.storage.from('product-images').getPublicUrl(data.path);
  return urlData.publicUrl;
}

const MAX_GALLERY_IMAGES = 6;

// One optional hero `image` plus up to six `images` gallery files per request.
const PRODUCT_UPLOAD = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'images', maxCount: MAX_GALLERY_IMAGES }
]);

function uploadedFiles(req) {
  const files = req.files || {};
  return {
    primary: (files.image && files.image[0]) || null,
    gallery: files.images || []
  };
}

// Appends gallery rows to product_images. sort_order continues from the highest
// existing value so ordering stays stable as photos are added.
async function addProductImages(db, productId, urls) {
  if (!urls.length) return;
  const { data: existing, error } = await db
    .from('product_images')
    .select('sort_order')
    .eq('product_id', productId);
  if (error) throw error;
  const next =
    (existing || []).reduce((max, row) => Math.max(max, row.sort_order ?? 0), -1) + 1;
  const rows = urls.map((url, index) => ({
    product_id: productId,
    url,
    sort_order: next + index,
    is_primary: false
  }));
  const { error: insertError } = await db.from('product_images').insert(rows);
  if (insertError) throw insertError;
}

// Mirrors the hero image into product_images so the gallery table always
// contains the primary photo too.
async function setPrimaryImage(db, productId, url) {
  const { error: clearError } = await db
    .from('product_images')
    .delete()
    .eq('product_id', productId)
    .eq('is_primary', true);
  if (clearError) throw clearError;
  const { error } = await db
    .from('product_images')
    .insert({ product_id: productId, url, is_primary: true, sort_order: 0 });
  if (error) throw error;
}

// Storage object path for a public URL from the product-images bucket, or null.
function storagePathFromPublicUrl(url) {
  const marker = '/storage/v1/object/public/product-images/';
  if (typeof url !== 'string') return null;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  const raw = url.slice(at + marker.length).split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// All products, including inactive ones. Only admin RLS returns those.
app.get('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    let query = req.db.from('products').select('*, categories (name, slug), product_images (*)');
    if (req.query.search) {
      const pattern = ilikeValue(req.query.search);
      if (pattern) {
        query = query.or(`name.ilike.${pattern},sku.ilike.${pattern}`);
      }
    }
    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Create a product, optionally with an image (`image`) and gallery photos
// (`images`, up to six files). Both are stored in Supabase Storage and recorded
// in product_images; `image` also becomes products.image_url.
app.post('/api/admin/products', requireAdmin, PRODUCT_UPLOAD, async (req, res) => {
  try {
    const { payload, error: parseError } = parseProductPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });

    for (const field of REQUIRED_ON_CREATE) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    const { primary, gallery } = uploadedFiles(req);

    // Insert first so a duplicate slug/sku fails before any file is uploaded.
    const { data: created, error } = await req.db
      .from('products')
      .insert(payload)
      .select()
      .maybeSingle();
    if (error) throw error;

    if (primary) {
      const url = await uploadProductImage(req.db, primary, payload.slug);
      const { error: imageError } = await req.db
        .from('products')
        .update({ image_url: url })
        .eq('id', created.id);
      if (imageError) throw imageError;
      await setPrimaryImage(req.db, created.id, url);
    }

    const galleryUrls = [];
    for (const file of gallery) {
      galleryUrls.push(await uploadProductImage(req.db, file, payload.slug));
    }
    if (galleryUrls.length) await addProductImages(req.db, created.id, galleryUrls);

    const { data: full } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*)')
      .eq('id', created.id)
      .maybeSingle();
    res.status(201).json(full || created);
  } catch (error) {
    fail(res, error);
  }
});

// Update a product. Partial update: only supplied keys change. An `image` file
// replaces the hero photo; `images` files are appended to the gallery.
app.put('/api/admin/products/:id', requireAdmin, PRODUCT_UPLOAD, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Product id must be a UUID' });
    }
    const { payload, error: parseError } = parseProductPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });

    const { data: existing, error: existingError } = await req.db
      .from('products')
      .select('id, slug')
      .eq('id', req.params.id)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const { primary, gallery } = uploadedFiles(req);
    const uploadSlug = payload.slug || existing.slug || existing.id;

    // Upload after the existence check so a bad id cannot leave files behind.
    let primaryUrl = null;
    if (primary) {
      primaryUrl = await uploadProductImage(req.db, primary, uploadSlug);
      payload.image_url = primaryUrl;
    }
    const galleryUrls = [];
    for (const file of gallery) {
      galleryUrls.push(await uploadProductImage(req.db, file, uploadSlug));
    }

    if (Object.keys(payload).length === 0 && galleryUrls.length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    if (Object.keys(payload).length > 0) {
      const { error: updateError } = await req.db
        .from('products')
        .update(payload)
        .eq('id', existing.id);
      if (updateError) throw updateError;
    }

    if (primaryUrl) await setPrimaryImage(req.db, existing.id, primaryUrl);
    if (galleryUrls.length) await addProductImages(req.db, existing.id, galleryUrls);

    const { data: full, error: fullError } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*)')
      .eq('id', existing.id)
      .maybeSingle();
    if (fullError) throw fullError;
    res.json(full);
  } catch (error) {
    fail(res, error);
  }
});

// Delete a product. product_images, cart_items and reviews cascade; order_items
// keep their row with product_id set to null (see schema.sql), so deleting a
// product that has been ordered now succeeds.
app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Product id must be a UUID' });
    }

    const { data: images, error: imagesError } = await req.db
      .from('product_images')
      .select('url')
      .eq('product_id', req.params.id);
    if (imagesError) throw imagesError;

    const { data, error } = await req.db
      .from('products')
      .delete()
      .eq('id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Product not found' });

    // Best effort: remove the files too. The rows are gone either way.
    const urls = new Set([...(images || []).map((image) => image.url), data.image_url].filter(Boolean));
    const paths = [...urls].map(storagePathFromPublicUrl).filter(Boolean);
    if (paths.length) {
      const { error: removeError } = await req.db.storage.from('product-images').remove(paths);
      if (removeError) console.error('Storage cleanup failed:', removeError.message);
    }

    res.json({ success: true, id: data.id });
  } catch (error) {
    fail(res, error);
  }
});

// Remove one gallery photo from a product and its Storage object.
app.delete('/api/admin/products/:id/images/:imageId', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id) || !isUuid(req.params.imageId)) {
      return res.status(400).json({ error: 'Product id and image id must be UUIDs' });
    }

    const { data, error } = await req.db
      .from('product_images')
      .delete()
      .eq('id', req.params.imageId)
      .eq('product_id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Image not found' });

    const path = storagePathFromPublicUrl(data.url);
    if (path) {
      const { error: removeError } = await req.db.storage.from('product-images').remove([path]);
      if (removeError) console.error('Storage cleanup failed:', removeError.message);
    }

    res.json({ success: true, id: data.id });
  } catch (error) {
    fail(res, error);
  }
});

// All orders, any customer
app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  try {
    let query = req.db
      .from('orders')
      .select('*, order_items (*, products (id, name, slug))');

    if (req.query.status) query = query.eq('status', req.query.status);
    if (req.query.limit) {
      const limit = parseInt(req.query.limit, 10);
      if (Number.isFinite(limit) && limit > 0) query = query.limit(limit);
    }

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// Must match the orders_status_check / orders_payment_status_check constraints
// in supabase/schema.sql, otherwise the database rejects the update.
const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];

// Move an order through its lifecycle
app.put('/api/admin/orders/:id/status', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Order id must be a UUID' });
    }
    const { status, payment_status, notes } = req.body || {};
    const updates = {};

    if (status !== undefined) {
      if (!ORDER_STATUSES.includes(status)) {
        return res.status(400).json({
          error: `status must be one of: ${ORDER_STATUSES.join(', ')}`
        });
      }
      updates.status = status;
    }
    if (payment_status !== undefined) {
      if (!PAYMENT_STATUSES.includes(payment_status)) {
        return res.status(400).json({
          error: `payment_status must be one of: ${PAYMENT_STATUSES.join(', ')}`
        });
      }
      updates.payment_status = payment_status;
    }
    if (notes !== undefined) updates.notes = notes;

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    const { data, error } = await req.db
      .from('orders')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Order not found' });

    res.json(data);
  } catch (error) {
    fail(res, error);
  }
});

// Unknown /api/* path: answer in JSON so a typo does not look like the API is
// down. Anything else gets Express's default 404.
app.use('/api', (req, res) => {
  res.status(404).json({
    error: `No route for ${req.method} ${req.originalUrl}`,
    hint: 'GET / lists every endpoint.'
  });
});

// Fallback error handler. Translates upload and body-parser failures into their
// real status codes: an oversized photo used to fall through to a generic 500
// even though the client could fix it.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error && error.name === 'MulterError') {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Images must be 4 MB or smaller.' });
    }
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({
        error: 'Too many images, or an unexpected file field. Use "image" (1) and "images" (up to 6).'
      });
    }
    return res.status(400).json({ error: 'The upload could not be processed.' });
  }
  if (error && error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  if (error && (error.type === 'entity.parse.failed' || error instanceof SyntaxError)) {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }

  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Shara Beddings API listening on port ${PORT}`);
    console.log('Database access: caller JWT only, RLS enforced, no service_role key.');
  });
}

// The helpers are exported for unit tests (test/helpers.test.js) without
// changing what Vercel imports: api/index.js re-exports the Express app.
module.exports = app;
module.exports.helpers = {
  isUuid,
  ilikeValue,
  parseProductPayload,
  storagePathFromPublicUrl,
  summarizeRatings,
  POSTGREST_ORDER_STATUSES: ORDER_STATUSES,
  POSTGREST_PAYMENT_STATUSES: PAYMENT_STATUSES
};


