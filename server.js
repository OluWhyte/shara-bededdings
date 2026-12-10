require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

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
    storefront: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3002',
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
        'PUT /api/admin/orders/:id/status'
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
    res.status(500).json({ error: error.message });
  }
});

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
      query = query.or(
        `name.ilike.%${req.query.search}%,description.ilike.%${req.query.search}%`
      );
    }
    if (req.query.featured === 'true') query = query.eq('is_featured', true);

    if (req.query.limit) {
      const limit = parseInt(req.query.limit, 10);
      if (Number.isFinite(limit) && limit > 0) query = query.limit(limit);
    }

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/cart', requireAuth, async (req, res) => {
  try {
    const { product_id, quantity, selected_options } = req.body;
    if (!product_id) {
      return res.status(400).json({ error: 'product_id is required' });
    }
    const userId = req.caller.user.id;
    const amount = parseInt(quantity, 10) > 0 ? parseInt(quantity, 10) : 1;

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
        selected_options: selected_options || null,
        user_id: userId
      })
      .select()
      .maybeSingle();
    if (error) throw error;
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.patch('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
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
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
    const { error } = await req.db
      .from('cart_items')
      .delete()
      .eq('id', req.params.item_id)
      .eq('user_id', req.caller.user.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
// Orders
// Totals are recomputed from the products table, never trusted from the body,
// so a client cannot post its own price.
app.post('/api/orders', requireAuth, async (req, res) => {
  try {
    const { items, tax, shipping, email, phone, shipping_address, billing_address, payment_method, notes } =
      req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }
    if (!shipping_address || typeof shipping_address !== 'object') {
      return res.status(400).json({ error: 'shipping_address is required' });
    }

    const userId = req.caller.user.id;
    const productIds = [...new Set(items.map((item) => item.product_id).filter(Boolean))];
    if (productIds.length === 0) {
      return res.status(400).json({ error: 'Every item needs a product_id' });
    }

    const { data: products, error: productsError } = await req.db
      .from('products')
      .select('id, name, price, stock_quantity')
      .in('id', productIds);
    if (productsError) throw productsError;

    const byId = new Map((products || []).map((product) => [product.id, product]));

    const lineItems = [];
    let subtotal = 0;
    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product) {
        return res.status(400).json({ error: `Product ${item.product_id} is unavailable` });
      }
      const quantity = parseInt(item.quantity, 10);
      if (!Number.isFinite(quantity) || quantity < 1) {
        return res.status(400).json({ error: 'Item quantities must be positive integers' });
      }
      const unitPrice = Number(product.price);
      subtotal += unitPrice * quantity;
      lineItems.push({
        product_id: product.id,
        quantity,
        price: unitPrice,
        selected_options: item.selected_options || null
      });
    }

    const taxAmount = Number(tax) || 0;
    const shippingAmount = Number(shipping) || 0;
    const total = subtotal + taxAmount + shippingAmount;

    const { data: order, error: orderError } = await req.db
      .from('orders')
      .insert({
        user_id: userId,
        email: email || req.caller.user.email,
        phone: phone || null,
        status: 'pending',
        payment_status: 'pending',
        subtotal,
        tax: taxAmount,
        shipping: shippingAmount,
        total,
        shipping_address: shipping_address || null,
        billing_address: billing_address || shipping_address || null,
        payment_method: payment_method || null,
        notes: notes || null
      })
      .select()
      .maybeSingle();
    if (orderError) throw orderError;

    const { error: itemsError } = await req.db
      .from('order_items')
      .insert(lineItems.map((item) => ({ ...item, order_id: order.id })));
    if (itemsError) throw itemsError;

    // Cart is cleared only after the order and its items exist.
    await req.db.from('cart_items').delete().eq('user_id', userId);

    res.status(201).json({ success: true, order });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Orders for the caller. Admin may read any user's orders.
app.get('/api/orders/:userId', requireAuth, async (req, res) => {
  try {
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

// Create a review as the caller
app.post('/api/reviews', requireAuth, async (req, res) => {
  try {
    const { product_id, rating, title, review_text } = req.body;
    const parsedRating = parseInt(rating, 10);
    if (!product_id) {
      return res.status(400).json({ error: 'product_id is required' });
    }
    if (!Number.isFinite(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return res.status(400).json({ error: 'rating must be between 1 and 5' });
    }

    // Name comes from the verified token, not the request body.
    const metadata = req.caller.user.user_metadata || {};
    const reviewerName =
      metadata.full_name ||
      metadata.name ||
      (req.caller.user.email || '').split('@')[0] ||
      'Customer';

    const { data, error } = await req.db
      .from('reviews')
      .insert({
        product_id,
        user_id: req.caller.user.id,
        rating: parsedRating,
        title: title || null,
        review_text: review_text || null,
        reviewer_name: reviewerName,
        verified_purchase: false
      })
      .select()
      .maybeSingle();
    if (error) throw error;
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});


app.get('/api/products/:productId/reviews', optionalAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('reviews')
      .select('id, product_id, rating, title, review_text, verified_purchase, reviewer_name, created_at')
      .eq('product_id', req.params.productId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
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

// All products, including inactive ones. Only admin RLS returns those.
app.get('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    let query = req.db.from('products').select('*, categories (name, slug)');
    if (req.query.search) {
      query = query.or(
        `name.ilike.%${req.query.search}%,sku.ilike.%${req.query.search}%`
      );
    }
    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create a product, optionally with an image
app.post('/api/admin/products', requireAdmin, upload.single('image'), async (req, res) => {
  try {
    const { payload, error: parseError } = parseProductPayload(req.body);
    if (parseError) return res.status(400).json({ error: parseError });

    for (const field of REQUIRED_ON_CREATE) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    if (req.file) {
      payload.image_url = await uploadProductImage(req.db, req.file, payload.slug);
    }

    const { data, error } = await req.db
      .from('products')
      .insert(payload)
      .select()
      .maybeSingle();
    if (error) throw error;

    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update a product. Partial update: only supplied keys change.
app.put('/api/admin/products/:id', requireAdmin, upload.single('image'), async (req, res) => {
  try {
    const { payload, error: parseError } = parseProductPayload(req.body);
    if (parseError) return res.status(400).json({ error: parseError });

    if (req.file) {
      payload.image_url = await uploadProductImage(
        req.db,
        req.file,
        payload.slug || req.params.id
      );
    }

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    const { data, error } = await req.db
      .from('products')
      .update(payload)
      .eq('id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Product not found' });

    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a product
app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('products')
      .delete()
      .eq('id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Product not found' });
    res.json({ success: true, id: data.id });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

// Must match the orders_status_check / orders_payment_status_check constraints
// in supabase/schema.sql, otherwise the database rejects the update.
const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];

// Move an order through its lifecycle
app.put('/api/admin/orders/:id/status', requireAdmin, async (req, res) => {
  try {
    const { status, payment_status, notes } = req.body;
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
    res.status(500).json({ error: error.message });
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

// Fallback error handler
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Shara Beddings API listening on port ${PORT}`);
    console.log('Database access: caller JWT only, RLS enforced, no service_role key.');
  });
}

module.exports = app;


