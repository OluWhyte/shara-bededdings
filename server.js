require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
// Online payment (Paystack hosted checkout): pure helpers + the two Paystack
// calls. The database half of the flow lives in payment-ops.js.
const payments = require('./payments');
// Service layer. The API owns every operation: each one is a function in these
// modules that runs inside one Postgres transaction (see db.js).
const db = require('./db');
const rules = require('./order-rules');
const orders = require('./orders');
const paymentOps = require('./payment-ops');
const accounts = require('./accounts');
const catalog = require('./catalog');
const cart = require('./cart');
const reviewOps = require('./reviews');
const { DEFAULT_DELIVERY_SETTINGS, DELIVERY_SETTINGS_FIELDS, withDeliverySettings } = rules;

const app = express();
const PORT = process.env.PORT || 3001;

const SUPABASE_URL = process.env.SUPABASE_URL;
// Publishable key only. It is used for two things that are not the database:
// verifying access tokens against Supabase Auth and uploading images to
// Supabase Storage (which checks the caller's own JWT via the storage policies).
// Data access goes through db.js and its DATABASE_URL connection instead.
// No service_role key is used anywhere in this file.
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

// Anonymous Supabase client: used to validate access tokens against Supabase
// Auth. It is not used for data queries.
const anonClient = createClient(SUPABASE_URL, SUPABASE_KEY, CLIENT_OPTIONS);

// Storage-only client scoped to one caller: Supabase Storage checks the caller's
// own JWT (the storage policies require is_admin() for writes), so image uploads
// and deletes keep working without a service_role key. Data access no longer
// goes through this client - see db.js.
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

// Default delivery address saved on profiles.address. Kept in the same shape as
// orders.delivery_address so checkout can pre-fill directly. Required lines must
// be non-empty; optional lines are stored as null so the client can distinguish
// "not supplied" from an intentional value.
const PROFILE_ADDRESS_LIMITS = {
  line1: 200,
  line2: 200,
  city: 100,
  region: 100,
  postal_code: 20,
  country: 100
};

function parseProfileAddress(raw) {
  if (raw === null) return { value: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Address must be an object' };
  }

  const address = {};
  for (const [key, limit] of Object.entries(PROFILE_ADDRESS_LIMITS)) {
    const value = raw[key];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return { error: `${key} must be text` };
    }
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length > limit) {
      return { error: `${key} must be ${limit} characters or fewer` };
    }
    address[key] = text || null;
  }

  if (!address.line1) return { error: 'Address line 1 is required' };
  if (!address.city) return { error: 'City is required' };
  if (!address.country) return { error: 'Country is required' };
  return { value: address };
}

// The profile fields an account owner or an admin may change. Shared by
// PUT /api/me (own profile) and PUT /api/admin/users/:id (editing a customer)
// so both paths validate identically. Returns { updates } containing only the
// supplied, supported columns, or { error }.
function parseProfilePayload(body) {
  const raw = body && typeof body === 'object' ? body : {};
  const updates = {};

  if (typeof raw.first_name === 'string') updates.first_name = raw.first_name.trim();
  if (typeof raw.last_name === 'string') updates.last_name = raw.last_name.trim();
  // Backwards compatibility for older clients that still send a single name.
  if (
    typeof raw.first_name !== 'string' &&
    typeof raw.last_name !== 'string' &&
    typeof raw.full_name === 'string'
  ) {
    const parts = raw.full_name.trim().split(/\s+/);
    updates.first_name = parts[0] || '';
    updates.last_name = parts.slice(1).join(' ');
  }
  if (typeof raw.phone === 'string') updates.phone = raw.phone.trim();
  if (raw.address !== undefined) {
    const parsedAddress = parseProfileAddress(raw.address);
    if (parsedAddress.error) return { error: parsedAddress.error };
    updates.address = parsedAddress.value;
  }

  if (Object.keys(updates).length === 0) {
    return { error: 'No supported fields supplied' };
  }
  return { updates };
}

// Wording for "Postgres is unreachable" from either of the two clients that can
// still touch it: the pg connection pool (ECONNREFUSED, pool timeout, dropped
// connection) and Supabase Auth (status 0 transport failure, "Database error
// querying schema"), which needs Postgres too.
const DB_UNAVAILABLE_PATTERN =
  /not reachable|unreachable|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|PGRST00[0-3]|database error (querying|finding|deleting)|project is paused|has been paused|paused for inactivity|too many clients|timeout (expired|acquiring)|timeout exceeded when trying to connect|Connection terminated|connection error|server closed the connection|remaining connection slots|the database system is (starting up|shutting down)|password authentication failed/i;

function isDatabaseUnavailable(error) {
  if (!error) return false;
  if (error.status === 0) return true;
  const text = `${error.code || ''} ${error.message || ''} ${error.details || ''}`;
  if (DB_UNAVAILABLE_PATTERN.test(text)) return true;
  // 502/503/504 come from the gateway in front of Supabase: the backend is
  // down, which is not the caller's fault.
  return typeof error.status === 'number' && error.status >= 502 && error.status <= 504;
}

// 503 with a machine-readable code, so the admin panel can show a "database is
// offline" pop-up instead of blaming the admin's sign-in.
function databaseUnavailable(res) {
  return res.status(503).json({
    error: 'The store database is not reachable right now. Please try again in a moment.',
    code: 'DB_UNAVAILABLE'
  });
}

// Sends a safe error response. The real error is logged server-side; the client
// gets a stable message instead of raw Postgres text (which can leak table
// names, constraint names and SQL fragments). Errors the service layer raises on
// purpose (`db.appError(status, message, code)`) carry their HTTP status and are
// passed through as-is. Postgres error codes are mapped the same way as before:
// '23505' unique violation, '23503' missing reference, '22P02' bad input,
// '42501' insufficient privilege. Responses that the client needs to tell apart
// carry a `code` next to the message; `error` stays the human wording.
function fail(res, error, fallback = 'Something went wrong. Please try again.') {
  const code = error && error.code;
  console.error(
    'API error:',
    (error && error.message) || error,
    code ? `(code ${code})` : ''
  );
  if (res.headersSent) return;
  if (error && error.expose && typeof error.status === 'number') {
    const body = { error: error.message };
    if (code) body.code = code;
    return res.status(error.status).json(body);
  }
  if (code === 'DATABASE_NOT_CONFIGURED') return databaseUnavailable(res);
  if (isDatabaseUnavailable(error)) return databaseUnavailable(res);
  if (code === '42501') {
    return res.status(403).json({ error: 'Administrator privileges required' });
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

// ---------------------------------------------------------------------------
// Paystack webhook
// ---------------------------------------------------------------------------
// Registered BEFORE bodyParser.json() on purpose: the HMAC-SHA512 signature
// covers the exact bytes Paystack posted, so the body must arrive unparsed.
// There is no auth token here - the signature is the authentication - and
// nothing in the body is trusted: the reference is re-verified with Paystack
// (GET /transaction/verify) and only then handed to paymentOps.settleOrderPaid()
// / paymentOps.settleOrderFailed(), which re-check the amount against
// orders.total themselves. A replayed webhook therefore cannot settle an order
// twice (settlement is idempotent) and a forged one cannot settle anything.
app.post(
  '/api/payments/webhook',
  express.raw({ type: () => true, limit: '100kb' }),
  async (req, res) => {
    try {
      const secret = payments.paystackSecretKey();
      if (!secret || !db.databaseConfigured()) {
        // 200 on purpose: missing env vars are our problem, not something
        // Paystack should keep retrying.
        console.error('Paystack webhook received but payment env is not configured.');
        return res.json({ received: true, ignored: 'not_configured' });
      }

      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!payments.signatureIsValid(rawBody, req.headers['x-paystack-signature'], secret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }

      let payload = null;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch (error) {
        payload = null;
      }
      const event = payments.parseWebhookEvent(payload);
      if (!event) {
        return res.status(400).json({ error: 'Unrecognised webhook payload' });
      }

      if (
        !['charge.success', 'charge.failed'].includes(event.event) ||
        !payments.paymentReferenceIsValid(event.reference)
      ) {
        // Transfers, subscriptions and anything else are not ours to act on.
        return res.json({ received: true, ignored: event.event });
      }

      // Never settle from the body: ask Paystack what actually happened.
      const verified = await payments.verifyTransaction(event.reference, { secret });
      const outcome = await settlePayment(verified, null, event.reference);
      const settled = outcome.settlement ? outcome.settlement.status : null;
      console.log(
        `Paystack webhook ${event.event} ${event.reference}: ${outcome.outcome}` +
          (settled ? ` (${settled})` : '')
      );
      if (outcome.outcome === 'mismatch') {
        // The payment was real but does not equal the order total: it is
        // recorded on the order (see settlePayment) and stays unsettled.
        console.error('Paystack webhook amount/currency mismatch', {
          reference: event.reference,
          rejected: outcome.rejected || null
        });
      }
      res.json({ received: true });
    } catch (error) {
      // 5xx so Paystack retries; every settlement call is idempotent.
      console.error('Paystack webhook failed:', error && error.message);
      res.status(500).json({ error: 'Webhook processing failed' });
    }
  }
);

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

// Verifies the JWT with Supabase Auth. Returns { caller, invalid, unavailable }
// so callers can tell "no token" apart from "bad token" apart from "Supabase
// itself is down".
async function resolveCaller(req) {
  const token = readBearerToken(req);
  if (!token) return { caller: null, invalid: false, unavailable: false };

  let result;
  try {
    result = await anonClient.auth.getUser(token);
  } catch (error) {
    // supabase-js normally returns { error }, but a thrown transport failure
    // means the same thing: Supabase could not be reached.
    result = { data: null, error };
  }
  const { data, error } = result || {};

  if (error || !data || !data.user) {
    // A paused or unreachable database makes Supabase Auth fail too. Report
    // that instead of claiming the token is bad, which would sign the admin
    // out over an outage they cannot fix.
    if (isDatabaseUnavailable(error)) {
      return { caller: null, invalid: false, unavailable: true };
    }
    return { caller: null, invalid: true, unavailable: false };
  }

  return { caller: { token, user: data.user }, invalid: false, unavailable: false };
}

// The identity every service-layer operation runs as: the verified Supabase user
// (id, email, admin flag from the signed app_metadata claim) plus the token
// metadata used for display names. Null when nobody is signed in.
function actorFor(req) {
  const user = (req.caller && req.caller.user) || null;
  if (!user) return null;
  return {
    id: user.id,
    email: user.email || null,
    isAdmin: ((user.app_metadata || {}).role === 'admin'),
    metadata: user.user_metadata || {}
  };
}

// Public endpoints: work with or without a token.
async function optionalAuth(req, res, next) {
  try {
    const { caller, invalid, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
    if (invalid) {
      return res.status(401).json({ error: 'Invalid or expired access token' });
    }
    req.caller = caller;
    req.storage = caller ? clientFor(caller.token) : anonClient;
    next();
  } catch (error) {
    next(error);
  }
}

// Every signed-in account has a profile row. Supabase Auth writes auth.users
// directly during signup and there is no database trigger any more, so the row
// is created on the user's first authenticated API call (insert ... on conflict
// do nothing - a no-op for every existing account).
async function attachCaller(req, res, caller) {
  req.caller = caller;
  req.storage = clientFor(caller.token);
  try {
    await accounts.ensureProfile(caller.user);
  } catch (error) {
    fail(res, error);
    return false;
  }
  return true;
}

async function requireAuth(req, res, next) {
  try {
    const { caller, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
    if (!caller) {
      return res.status(401).json({ error: 'A valid access token is required' });
    }
    if (!(await attachCaller(req, res, caller))) return;
    next();
  } catch (error) {
    next(error);
  }
}

// Admin gate. The role lives in app_metadata, which only Supabase Auth can
// write, so a user cannot promote themselves. This is the API-level check
// (clear 403s); the RLS policies that still guard the public PostgREST surface
// enforce the same rule at the database level.
async function requireAdmin(req, res, next) {
  try {
    const { caller, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
    if (!caller) {
      return res.status(401).json({ error: 'A valid access token is required' });
    }
    const role = caller.user.app_metadata && caller.user.app_metadata.role;
    if (role !== 'admin') {
      return res.status(403).json({ error: 'Administrator privileges required' });
    }
    if (!(await attachCaller(req, res, caller))) return;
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
    service: 'AffordableComfort API',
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
        'GET /api/material-info',
        'GET /api/landing-content',
        'POST /api/payments/webhook'
      ],
      scheduled: [
        'GET /api/cron/expire-orders'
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
        'POST /api/orders/:id/pay',
        'POST /api/payments/verify',
        'GET /api/products/:productId/review-eligibility',
        'POST /api/reviews'
      ],
      admin: [
        'GET /api/admin/products',
        'POST /api/admin/products',
        'PUT /api/admin/products/:id',
        'DELETE /api/admin/products/:id',
        'GET /api/admin/orders',
        'PUT /api/admin/orders/:id/status',
        'GET /api/admin/users',
        'GET /api/admin/users/:id',
        'PUT /api/admin/users/:id',
        'PUT /api/admin/users/:id/role',
        'DELETE /api/admin/products/:id/images/:imageId',
        'GET /api/admin/landing-content',
        'PUT /api/admin/landing-content'
      ]
    },
    auth: 'Send "Authorization: Bearer <supabase access token>" for signedIn and admin routes; scheduled routes are called by Vercel Cron with "Authorization: Bearer <CRON_SECRET>".',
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
    res.json(await catalog.listCategories());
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
async function attachProductRatings(products) {
  const list = Array.isArray(products) ? products : [];
  const ids = list.map((product) => product && product.id).filter(Boolean);
  if (ids.length === 0) return list;

  const ratings = summarizeRatings(await catalog.productRatings(ids));
  return list.map((product) => {
    const rating = ratings[product.id];
    return {
      ...product,
      average_rating: rating ? rating.average_rating : null,
      review_count: rating ? rating.review_count : 0
    };
  });
}

// Flattens embedded product_sections rows into a simple homepage_sections array
// so every product response has the same shape for the storefront and admin UI.
function withProductSections(rows) {
  return (rows || []).map((row) => {
    if (!row) return row;
    const { product_sections, ...rest } = row;
    const sections = Array.isArray(product_sections)
      ? product_sections.map((entry) => entry && entry.section).filter(Boolean)
      : [];
    return { ...rest, homepage_sections: sections };
  });
}

// ---------------------------------------------------------------------------
// Catalogue filtering
// ---------------------------------------------------------------------------
// The catalogue is small enough that one authorised read per request is safer
// and simpler than composing dozens of PostgREST filters. All narrowing happens
// here, so search, multi-select attributes, sale/stock flags and column-to-column
// comparisons behave identically for every caller. The response also includes
// facets computed from the un-narrowed scope so filter options never disappear
// while the shopper is choosing them.

const PRODUCT_SORTS = ['newest', 'price-asc', 'price-desc', 'name'];
const DEFAULT_CATALOG_PAGE_SIZE = 12;
const MAX_CATALOG_PAGE_SIZE = 100;

const SUPPORTED_CURRENCIES = ['NGN', 'USD'];
const DEFAULT_CURRENCY = 'NGN';

function normalizeCurrency(value, fallback = DEFAULT_CURRENCY) {
  const code = String(value ?? '').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(code) ? code : fallback;
}

function productCurrency(product) {
  return normalizeCurrency(product && product.currency);
}

function queryParamValue(value) {
  if (Array.isArray(value)) return value.length ? queryParamValue(value[0]) : undefined;
  return value;
}

function queryParamList(value) {
  const raw = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  const result = [];
  const seen = new Set();
  for (const item of raw) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const value = trimmed.slice(0, 80);
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(value);
      if (result.length >= 20) return result;
    }
  }
  return result;
}

function parseCatalogBoolean(value) {
  const raw = queryParamValue(value);
  if (raw === undefined || raw === null || raw === '') return null;
  if (raw === true || raw === 1 || raw === '1') return true;
  if (raw === false || raw === 0 || raw === '0') return false;
  const text = String(raw).toLowerCase();
  if (text === 'true') return true;
  if (text === 'false') return false;
  return null;
}

function parseCatalogNumber(value) {
  const raw = queryParamValue(value);
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveInteger(value, fallback) {
  const raw = queryParamValue(value);
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCatalogQuery(query = {}) {
  const sortRaw = queryParamValue(query.sort);
  const sort = PRODUCT_SORTS.includes(sortRaw) ? sortRaw : 'newest';
  const limit = parsePositiveInteger(query.limit, DEFAULT_CATALOG_PAGE_SIZE);
  const currencyRaw = String(queryParamValue(query.currency) ?? '').trim().toUpperCase();
  return {
    categories: queryParamList(query.category),
    sections: queryParamList(query.section).filter((section) => HOMEPAGE_SECTIONS.includes(section)),
    search: String(queryParamValue(query.search) ?? '').trim().slice(0, 100),
    currency: SUPPORTED_CURRENCIES.includes(currencyRaw) ? currencyRaw : '',
    minPrice: parseCatalogNumber(query.min_price),
    maxPrice: parseCatalogNumber(query.max_price),
    materials: queryParamList(query.material),
    sizes: queryParamList(query.size),
    colors: queryParamList(query.color),
    patterns: queryParamList(query.pattern),
    brands: queryParamList(query.brand),
    inStock: parseCatalogBoolean(query.in_stock),
    onSale: parseCatalogBoolean(query.on_sale),
    showOnHomepage: parseCatalogBoolean(query.show_on_homepage),
    featured: parseCatalogBoolean(query.featured),
    sort,
    page: parsePositiveInteger(query.page, 1),
    limit: Math.min(limit, MAX_CATALOG_PAGE_SIZE)
  };
}

function productPrice(product) {
  const parsed = Number(product && product.price);
  return Number.isFinite(parsed) ? parsed : 0;
}

function productIsOnSale(product) {
  if (!product || product.compare_at_price === null || product.compare_at_price === undefined) {
    return false;
  }
  const compareAt = Number(product.compare_at_price);
  return Number.isFinite(compareAt) && compareAt > productPrice(product);
}

function productSections(product) {
  return Array.isArray(product && product.homepage_sections) ? product.homepage_sections : [];
}

function productColorNames(product) {
  const names = new Set();
  if (product && product.color) names.add(String(product.color).trim());
  const variants = product && Array.isArray(product.color_variants) ? product.color_variants : [];
  for (const variant of variants) {
    if (variant && typeof variant.name === 'string' && variant.name.trim()) {
      names.add(variant.name.trim());
    }
  }
  return [...names].filter(Boolean);
}

function productMatchesSearch(product, term) {
  if (!term) return true;
  const tokens = term.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = [
    product.name,
    product.short_description,
    product.description,
    product.brand,
    product.sku,
    product.material,
    product.size,
    product.color,
    product.pattern,
    product.slug,
    product.categories && product.categories.name,
    ...productColorNames(product)
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function matchesSelectedValues(selected, values) {
  if (!selected || selected.length === 0) return true;
  const wanted = new Set(selected.map((value) => value.toLowerCase()));
  return values.some((value) => value && wanted.has(String(value).toLowerCase()));
}

function facetCounts(products, valuesForProduct) {
  const counts = new Map();
  for (const product of products) {
    const values = new Set(
      valuesForProduct(product)
        .map((value) => String(value).trim())
        .filter(Boolean)
    );
    for (const value of values) {
      counts.set(value, (counts.get(value) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([value, count]) => ({ value, count }));
}

function buildProductFacets(products) {
  const currencies = Array.from(new Set(products.map(productCurrency)));
  const prices = products.map(productPrice).filter((price) => Number.isFinite(price));
  const singleCurrency = currencies.length === 1 ? currencies[0] : null;
  return {
    materials: facetCounts(products, (product) => (product.material ? [product.material] : [])),
    sizes: facetCounts(products, (product) => (product.size ? [product.size] : [])),
    colors: facetCounts(products, productColorNames),
    patterns: facetCounts(products, (product) => (product.pattern ? [product.pattern] : [])),
    brands: facetCounts(products, (product) => (product.brand ? [product.brand] : [])),
    currencies: facetCounts(products, (product) => [productCurrency(product)]),
    // A price range or price sort only makes sense inside one currency: 100 USD
    // is not comparable to 100 NGN without an exchange rate.
    price_currency: singleCurrency,
    price_min: singleCurrency && prices.length ? Math.min(...prices) : null,
    price_max: singleCurrency && prices.length ? Math.max(...prices) : null,
    in_stock_count: products.filter((product) => Number(product.stock_quantity) > 0).length,
    on_sale_count: products.filter(productIsOnSale).length
  };
}

function compareProducts(a, b, sort) {
  const byName = () => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const byId = () => String(a.id).localeCompare(String(b.id));
  const byCurrency = () => productCurrency(a).localeCompare(productCurrency(b));

  switch (sort) {
    case 'price-asc': {
      const currencyDiff = byCurrency();
      if (currencyDiff !== 0) return currencyDiff;
      const diff = productPrice(a) - productPrice(b);
      return diff !== 0 ? diff : byName() || byId();
    }
    case 'price-desc': {
      const currencyDiff = byCurrency();
      if (currencyDiff !== 0) return currencyDiff;
      const diff = productPrice(b) - productPrice(a);
      return diff !== 0 ? diff : byName() || byId();
    }
    case 'name':
      return byName() || byId();
    default: {
      const diff = String(b.created_at || '').localeCompare(String(a.created_at || ''));
      return diff !== 0 ? diff : byId();
    }
  }
}

function queryProductCatalogue(products, query = {}) {
  const filters = parseCatalogQuery(query);
  const base = (products || []).filter((product) => {
    if (!product) return false;

    if (filters.categories.length > 0) {
      const slug = product.categories && product.categories.slug;
      const matched = filters.categories.some(
        (value) =>
          (slug && value.toLowerCase() === String(slug).toLowerCase()) ||
          (product.category_id && value.toLowerCase() === String(product.category_id).toLowerCase())
      );
      if (!matched) return false;
    }

    if (filters.sections.length > 0) {
      const sections = productSections(product);
      if (!filters.sections.some((section) => sections.includes(section))) return false;
    }

    if (filters.showOnHomepage !== null) {
      if (Boolean(product.show_on_homepage) !== filters.showOnHomepage) return false;
    }
    if (filters.featured !== null) {
      if (Boolean(product.is_featured) !== filters.featured) return false;
    }
    if (!productMatchesSearch(product, filters.search)) return false;
    return true;
  });

  const baseCurrencies = Array.from(new Set(base.map(productCurrency)));
  const currencyPool = filters.currency
    ? base.filter((product) => productCurrency(product) === filters.currency)
    : base;
  const facets = buildProductFacets(currencyPool);
  // Keep every currency visible in the filter panel even after one is selected.
  facets.currencies = facetCounts(base, (product) => [productCurrency(product)]);
  const canFilterByPrice = Boolean(filters.currency) || baseCurrencies.length <= 1;

  const filtered = currencyPool.filter((product) => {
    if (canFilterByPrice) {
      const price = productPrice(product);
      if (filters.minPrice !== null && price < filters.minPrice) return false;
      if (filters.maxPrice !== null && price > filters.maxPrice) return false;
    }
    if (!matchesSelectedValues(filters.materials, product.material ? [product.material] : [])) return false;
    if (!matchesSelectedValues(filters.sizes, product.size ? [product.size] : [])) return false;
    if (!matchesSelectedValues(filters.colors, productColorNames(product))) return false;
    if (!matchesSelectedValues(filters.patterns, product.pattern ? [product.pattern] : [])) return false;
    if (!matchesSelectedValues(filters.brands, product.brand ? [product.brand] : [])) return false;
    if (filters.inStock !== null) {
      if ((Number(product.stock_quantity) > 0) !== filters.inStock) return false;
    }
    if (filters.onSale !== null) {
      if (productIsOnSale(product) !== filters.onSale) return false;
    }
    return true;
  });

  filtered.sort((a, b) => compareProducts(a, b, filters.sort));
  const total = filtered.length;
  const totalPages = Math.ceil(total / filters.limit);
  const offset = (filters.page - 1) * filters.limit;
  const items = filtered.slice(offset, offset + filters.limit);

  return {
    items,
    total,
    page: filters.page,
    page_size: filters.limit,
    total_pages: totalPages,
    facets
  };
}

// Products list. Returns a paginated response:
// { items, total, page, page_size, total_pages, facets }.
app.get('/api/products', optionalAuth, async (req, res) => {
  try {
    const rows = await catalog.listProductsForCatalogue();
    const result = queryProductCatalogue(withProductSections(rows), req.query);
    res.json({
      ...result,
      items: await attachProductRatings(result.items)
    });
  } catch (error) {
    fail(res, error);
  }
});

// Product detail
app.get('/api/products/:slug', optionalAuth, async (req, res) => {
  try {
    const row = await catalog.getProductBySlug(req.params.slug);
    if (!row) return res.status(404).json({ error: 'Product not found' });
    const [withSections] = withProductSections([row]);
    const [product] = await attachProductRatings([withSections]);
    res.json(product);
  } catch (error) {
    fail(res, error);
  }
});

// Size guide
app.get('/api/size-guide', optionalAuth, async (req, res) => {
  try {
    res.json(await catalog.listSizeGuide(req.query.category));
  } catch (error) {
    fail(res, error);
  }
});

// Material info
app.get('/api/material-info', optionalAuth, async (req, res) => {
  try {
    res.json(await catalog.listMaterialInfo(req.query.material));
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
    const profile = await accounts.getProfile(req.caller.user.id);
    res.json({
      id: req.caller.user.id,
      email: req.caller.user.email,
      role: (req.caller.user.app_metadata || {}).role || 'customer',
      profile: profile || null
    });
  } catch (error) {
    fail(res, error);
  }
});

// Update own profile
app.put('/api/me', requireAuth, async (req, res) => {
  try {
    const { updates, error: parseError } = parseProfilePayload(req.body);
    if (parseError) {
      return res.status(400).json({ error: parseError });
    }

    res.json(await accounts.updateProfile(req.caller.user.id, updates));
  } catch (error) {
    fail(res, error);
  }
});

// Cart - always the caller's own rows, no user_id parameter accepted. The
// operations (stock checks, the one-currency rule, line updates) live in
// cart.js; each one is a single transaction that locks the product row.
app.get('/api/cart', requireAuth, async (req, res) => {
  try {
    res.json(await cart.cartWithProducts(req.caller.user.id));
  } catch (error) {
    fail(res, error);
  }
});

// Quote for the cart: the subtotal of the caller's rows plus the store's own
// delivery-fee/tax rules (order-rules.js), so the checkout page shows exactly
// what POST /api/orders will charge and no total is computed in the browser.
app.get('/api/cart/totals', requireAuth, async (req, res) => {
  try {
    const { currency, totals } = await cart.cartTotals(req.caller.user.id);
    res.json({ ...totals, currency });
  } catch (error) {
    fail(res, error);
  }
});

app.post('/api/cart', requireAuth, async (req, res) => {
  try {
    const { created, item } = await cart.addToCart(req.caller.user.id, req.body || {});
    res.status(created ? 201 : 200).json(item);
  } catch (error) {
    fail(res, error);
  }
});

app.patch('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
    // The row is scoped to the caller, so another customer's item id is simply
    // "not found" rather than a permission error.
    const result = await cart.updateCartItem(
      req.caller.user.id,
      req.params.item_id,
      (req.body || {}).quantity
    );
    if (result.status === 'not_found') {
      return res.status(404).json({ error: 'Cart item not found' });
    }
    res.json(result.item);
  } catch (error) {
    fail(res, error);
  }
});

app.delete('/api/cart/:item_id', requireAuth, async (req, res) => {
  try {
    await cart.removeCartItem(req.caller.user.id, req.params.item_id);
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
});
// Orders
// Order creation is orders.createOrder() (orders.js): one transaction that
// prices every line from the products table, locks and checks stock, decrements
// it, writes the order and its items and clears the cart. Tax and delivery fee
// come from the store's own rules (order-rules.js), never from the request body.
app.post('/api/orders', requireAuth, async (req, res) => {
  try {
    // Put the stock of abandoned checkouts back on sale before this order's
    // stock check runs (best-effort; see sweepExpiredOrders).
    await sweepExpiredOrders();

    const order = await orders.createOrder(actorFor(req), req.body || {});
    res.status(201).json({ success: true, order });
  } catch (error) {
    fail(res, error, 'The order could not be placed.');
  }
});

// ---------------------------------------------------------------------------
// Online payment (Paystack hosted checkout)
// ---------------------------------------------------------------------------
// The money path, in three steps:
//   1. POST /api/orders/:id/pay - paymentOps.beginPayment() mints a reference
//      and returns the amount, currency and email straight from the order row;
//      Paystack's hosted checkout is then initialised for exactly that amount.
//   2. The customer pays on Paystack's page and comes back to
//      /orders?reference=..., or Paystack calls POST /api/payments/webhook.
//   3. POST /api/payments/verify (or the webhook) asks Paystack what really
//      happened, and only paymentOps.settleOrderPaid() can make the order
//      'paid'. It re-checks the reference, the amount against orders.total x100
//      and the currency inside one transaction. No service_role key is involved
//      anywhere in this flow.

// Errors raised by payments.js about the payment provider itself (unreachable,
// refused) as opposed to errors about our own database.
function isGatewayError(error) {
  return Boolean(error) && error.code === 'PAYSTACK_ERROR';
}

function paymentGatewayFailed(res, error) {
  console.error('Paystack error:', error && error.message, error && error.status);
  return res.status(502).json({
    error: 'The payment provider could not be reached. Please try again in a moment.',
    code: 'PAYMENT_GATEWAY_ERROR'
  });
}

// How long an unpaid order may hold its stock before expireUnpaidOrders()
// cancels it (orders.js clamps this to at least 60 minutes). createOrder()
// reserves stock before any money moves, so without a sweep an abandoned
// checkout would keep its items out of the catalogue for ever.
function orderPaymentWindowMinutes(env = process.env) {
  const parsed = parseInt((env && env.ORDER_PAYMENT_WINDOW_MINUTES) || '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 120;
  return Math.max(60, parsed);
}

// Best-effort sweep of abandoned checkouts, run when an order is created or a
// payment is started (the scheduled sweep, if configured, calls the same
// operation). A failure here never blocks checkout: the stock is simply
// released on the next attempt.
async function sweepExpiredOrders() {
  try {
    await orders.expireUnpaidOrders(orderPaymentWindowMinutes());
  } catch (error) {
    console.error('Could not expire unpaid orders:', error && error.message);
  }
}

// ---------------------------------------------------------------------------
// Scheduled sweep (Vercel Cron)
// ---------------------------------------------------------------------------
// GET /api/cron/expire-orders - the same orders.expireUnpaidOrders() the two
// lazy call sites above run, but on a clock, so the stock an abandoned checkout
// is holding comes back even when nobody is shopping (see `crons` in
// vercel.json). Vercel sends `Authorization: Bearer <CRON_SECRET>` when that
// variable exists on the project.
//
// There is no user token here: the shared secret is the whole authentication,
// and the only thing the route can do is cancel overdue unpaid orders and
// release their stock - the exact work a signed-in customer's own checkout
// already triggers. Nothing in the request is read.

// Constant-time compare, so a wrong secret cannot be narrowed down by timing.
// timingSafeEqual throws on a length mismatch, and the length of a random
// secret is not the part worth hiding.
function safeSecretMatch(provided, expected) {
  const left = Buffer.from(String(provided), 'utf8');
  const right = Buffer.from(String(expected), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

// { ok: true } or { ok: false, code }. The code says why a call was refused, for
// whoever reads the log: CRON_NOT_CONFIGURED means this deployment has no
// CRON_SECRET (so Vercel Cron sent no header), CRON_UNAUTHORIZED means the
// secret did not match - somebody else called it.
function cronRequestAuthorized(req, env = process.env) {
  const secret = String((env && env.CRON_SECRET) || '').trim();
  if (!secret) return { ok: false, code: 'CRON_NOT_CONFIGURED' };
  const header = String((req && req.headers && req.headers.authorization) || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return { ok: false, code: 'CRON_UNAUTHORIZED' };
  return safeSecretMatch(match[1].trim(), secret)
    ? { ok: true }
    : { ok: false, code: 'CRON_UNAUTHORIZED' };
}

app.get('/api/cron/expire-orders', async (req, res) => {
  const auth = cronRequestAuthorized(req);
  if (!auth.ok) {
    if (auth.code === 'CRON_NOT_CONFIGURED') {
      console.error('Cron sweep was called but CRON_SECRET is not set on this deployment.');
    }
    return res.status(401).json({
      error:
        auth.code === 'CRON_NOT_CONFIGURED'
          ? 'The cron sweep is not configured on this deployment.'
          : 'A valid cron secret is required.',
      code: auth.code
    });
  }

  try {
    const result = await orders.expireUnpaidOrders(orderPaymentWindowMinutes());
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Scheduled order sweep failed:', error && error.message);
    fail(res, error, 'Expired orders could not be released.');
  }
});

// Turns a verified Paystack transaction into one settlement transaction
// (payment-ops.js). The verify route passes the order row so a mismatch is
// caught before the database is touched; the webhook passes no order and
// settleOrderPaid() makes the same comparison against the order row itself.
//
// A gateway-confirmed payment whose amount or currency does not equal the order
// total is never settled - and never silently dropped either:
// settleOrderFailed() records what Paystack confirmed on the order (as a
// 'failed' attempt with the mismatch as its gateway response, only while the
// order is still unpaid) so the admin sees the money on the order and can
// reconcile or refund it.
async function settlePayment(verified, order, reference) {
  const evaluation = payments.evaluatePayment(verified, order);

  if (evaluation.outcome === 'paid') {
    const settlement = await paymentOps.settleOrderPaid({
      reference,
      amountCents: verified.amountCents,
      currency: verified.currency,
      channel: verified.channel,
      gatewayResponse: verified.gatewayResponse,
      paidAt: verified.paidAt
    });
    if (
      settlement &&
      (settlement.status === 'amount_mismatch' || settlement.status === 'currency_mismatch')
    ) {
      const recorded = await paymentOps.settleOrderFailed({
        reference,
        status: settlement.status,
        gatewayResponse: payments.mismatchNote(verified, settlement, reference)
      });
      return {
        ...evaluation,
        outcome: 'mismatch',
        reason: 'The amount or currency received does not match this order.',
        settlement: recorded,
        rejected: settlement
      };
    }
    return { ...evaluation, settlement };
  }

  if (evaluation.outcome === 'failed') {
    const settlement = await paymentOps.settleOrderFailed({
      reference,
      status: verified ? verified.status : null,
      gatewayResponse: verified ? verified.gatewayResponse : null
    });
    return { ...evaluation, settlement };
  }

  if (evaluation.outcome === 'mismatch') {
    const expected = order
      ? { expected_amount: payments.toMinorUnits(order.total), expected_currency: order.currency }
      : null;
    const settlement = await paymentOps.settleOrderFailed({
      reference,
      status: 'amount_mismatch',
      gatewayResponse: payments.mismatchNote(verified, expected, reference)
    });
    return { ...evaluation, settlement };
  }

  // 'pending' never reaches the database.
  return { ...evaluation, settlement: null };
}

// The only URL a checkout reference is ever recorded or handed back with:
// Paystack's hosted checkout page (record_payment_checkout() enforces the same
// pattern in SQL).
const PAYSTACK_CHECKOUT_URL = /^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9]+$/;

// begin_payment() answers in_progress when the order already has a checkout
// open (minted in the last 30 minutes). This asks Paystack what became of that
// reference and decides what POST /api/orders/:id/pay should do:
//   { retry: true }              the checkout died (abandoned/failed/reversed): it
//                                is recorded as failed, so a fresh reference can
//                                be minted
//   { reply: { status, body } }  answer the request with this instead: already
//                                paid in the other window, paid but not the order
//                                total, still open (same Paystack page again) or
//                                open with no page recorded (409 in progress).
// That is what stops two tabs from ever being charged twice for one order.
async function resolveOpenCheckout(open) {
  const order = {
    total: open.total,
    currency: String(open.currency || 'NGN')
      .trim()
      .toUpperCase()
  };
  const verified = await payments.verifyTransaction(open.reference);
  if (verified && verified.reference && verified.reference !== open.reference) {
    throw new Error('Paystack returned a different reference than requested');
  }

  if (verified) {
    const evaluation = payments.evaluatePayment(verified, order);

    if (evaluation.outcome === 'failed') {
      await settlePayment(verified, order, open.reference);
      return { retry: true };
    }

    if (evaluation.outcome === 'paid' || evaluation.outcome === 'mismatch') {
      // Settle so the order reflects the payment, then answer accordingly.
      const outcome = await settlePayment(verified, order, open.reference);
      const settled = outcome.settlement ? outcome.settlement.status : null;
      if (outcome.outcome === 'paid' && (settled === 'paid' || settled === 'already_paid')) {
        return {
          reply: {
            status: 409,
            body: { error: 'This order has already been paid.', code: 'ORDER_ALREADY_PAID' }
          }
        };
      }
      if (outcome.outcome === 'paid' && settled === 'cancelled') {
        return {
          reply: {
            status: 409,
            body: { error: 'This order was cancelled and cannot be paid.', code: 'ORDER_CANCELLED' }
          }
        };
      }
      console.error('Payment confirmed by the gateway but not settled', {
        reference: open.reference,
        outcome: outcome.outcome,
        settlement: outcome.settlement || outcome.rejected || null
      });
      return {
        reply: {
          status: 409,
          body: {
            error: `A payment for this order was received but could not be matched to its total. Please contact support and quote reference ${open.reference}.`,
            code: 'PAYMENT_MISMATCH',
            reference: open.reference
          }
        }
      };
    }
    // Pending / ongoing: the shopper still has that checkout open.
  }

  if (typeof open.checkout_url === 'string' && PAYSTACK_CHECKOUT_URL.test(open.checkout_url)) {
    // Still open: send the shopper back to the very same Paystack page.
    return {
      reply: {
        status: 201,
        body: {
          success: true,
          order_id: open.order_id,
          reference: open.reference,
          amount: open.total,
          amount_cents: payments.toMinorUnits(open.total),
          currency: order.currency,
          authorization_url: open.checkout_url,
          resumed: true
        }
      }
    };
  }

  return {
    reply: {
      status: 409,
      body: {
        error:
          'A payment for this order is already in progress. Finish it in the Paystack window you already opened, or try again in a few minutes.',
        code: 'PAYMENT_IN_PROGRESS'
      }
    }
  };
}

// Starts (or restarts) online payment for one of the caller's own orders. The
// request body is ignored completely: begin_payment() mints the reference and
// returns the total, currency and email from the order row, so the client never
// supplies a price. Without PAYSTACK_SECRET_KEY this answers 503
// PAYMENTS_NOT_CONFIGURED and no order can be paid until it is set.
app.post('/api/orders/:id/pay', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Order id must be a UUID' });
    }
    if (!payments.paystackConfigured()) {
      return res.status(503).json({
        error: 'Online payment is not available right now. Please try again shortly.',
        code: 'PAYMENTS_NOT_CONFIGURED'
      });
    }

    // Put the stock of abandoned checkouts back on sale first (best-effort; see
    // sweepExpiredOrders). An order old enough to be swept is cancelled here and
    // answered as cancelled below.
    await sweepExpiredOrders();

    let started = await paymentOps.beginPayment(actorFor(req), req.params.id);

    // One live checkout per order: while a checkout is open, ask Paystack what
    // became of it instead of minting a second payable reference.
    if (started && started.status === 'in_progress') {
      if (!payments.paymentReferenceIsValid(started.reference)) {
        throw new Error('begin_payment returned an unexpected result');
      }
      const resolved = await resolveOpenCheckout(started);
      if (resolved.reply) {
        return res.status(resolved.reply.status).json(resolved.reply.body);
      }
      // The open checkout is dead and now recorded as failed: mint a fresh one.
      started = await paymentOps.beginPayment(actorFor(req), req.params.id);
      if (started && started.status === 'in_progress') {
        return res.status(409).json({
          error:
            'A payment for this order is already in progress. Please try again in a few minutes.',
          code: 'PAYMENT_IN_PROGRESS'
        });
      }
    }

    const state = started && started.status;
    if (state === 'not_found') {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (state === 'already_paid') {
      return res.status(409).json({
        error: 'This order has already been paid.',
        code: 'ORDER_ALREADY_PAID'
      });
    }
    if (state === 'cancelled') {
      return res.status(409).json({
        error: 'This order was cancelled and cannot be paid.',
        code: 'ORDER_CANCELLED'
      });
    }
    if (state === 'refunded') {
      return res.status(409).json({
        error: 'This order has been refunded and cannot be paid again.',
        code: 'ORDER_REFUNDED'
      });
    }
    if (state !== 'ok' || !payments.paymentReferenceIsValid(started.reference)) {
      throw new Error('begin_payment returned an unexpected result');
    }

    const currency = String(started.currency || 'NGN')
      .trim()
      .toUpperCase();
    if (!payments.supportedCurrencies().includes(currency)) {
      return res.status(409).json({
        error: `Online payment is not available for ${currency} orders yet.`,
        code: 'CURRENCY_NOT_SUPPORTED'
      });
    }
    if (!started.email) {
      return res.status(409).json({
        error:
          'This order has no email address for a payment receipt. Please add one to your account and try again.',
        code: 'ORDER_EMAIL_MISSING'
      });
    }
    // orders.total is decimal(10,2); Paystack charges in the subunit.
    const amountCents = payments.toMinorUnits(started.total);
    if (amountCents === null || amountCents !== Number(started.amount_cents)) {
      throw new Error('The order total could not be converted to the gateway subunit');
    }

    const { authorizationUrl } = await payments.initializeTransaction({
      email: started.email,
      amountCents,
      currency,
      reference: started.reference,
      // Bare /orders: Paystack appends ?trxref=…&reference=… on redirect.
      callbackUrl: payments.paymentCallbackUrl(),
      metadata: { order_id: started.order_id, reference: started.reference },
      channels: payments.paymentChannels()
    });

    // Remember the checkout page so a second tab (or a returning shopper) is
    // sent back to this same payment instead of starting a second one.
    // Best-effort: the checkout already exists and must not fail over this.
    if (PAYSTACK_CHECKOUT_URL.test(String(authorizationUrl || ''))) {
      try {
        const recorded = await paymentOps.recordPaymentCheckout(
          actorFor(req),
          started.order_id,
          started.reference,
          authorizationUrl
        );
        if (recorded && recorded.status !== 'ok') {
          console.error('Could not store the checkout URL:', recorded.status);
        }
      } catch (recordError) {
        console.error('Could not store the checkout URL:', recordError && recordError.message);
      }
    }

    res.status(201).json({
      success: true,
      order_id: started.order_id,
      reference: started.reference,
      amount: started.total,
      amount_cents: amountCents,
      currency,
      authorization_url: authorizationUrl
    });
  } catch (error) {
    if (isGatewayError(error)) return paymentGatewayFailed(res, error);
    fail(res, error, 'The payment could not be started.');
  }
});

// Confirms a payment for one of the caller's own orders. The storefront calls
// this when Paystack sends the customer back to /orders?reference=..., and the
// webhook is the other way in; both verify with Paystack and then settle through
// the restricted database role. Idempotent: calling it again on a paid order
// just reports paid, and nothing here can make an order paid without a payment
// whose amount and currency match the order exactly.
app.post('/api/payments/verify', requireAuth, async (req, res) => {
  try {
    const { reference, order_id: orderId } = req.body || {};
    if (!payments.paymentReferenceIsValid(reference)) {
      return res.status(400).json({ error: 'reference is not a valid payment reference' });
    }
    if (orderId !== undefined && orderId !== null && !isUuid(orderId)) {
      return res.status(400).json({ error: 'order_id must be a UUID' });
    }
    if (!payments.paystackConfigured() || !db.databaseConfigured()) {
      return res.status(503).json({
        error: 'Online payment is not available right now. Please try again shortly.',
        code: 'PAYMENTS_NOT_CONFIGURED'
      });
    }

    // Read the caller's own order (or any order, for an admin): the query is
    // scoped to the caller, so it can never read somebody else's order.
    const order = await orders.getOrderForVerify(actorFor(req), { orderId, reference });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!(order.payment_references || []).includes(reference)) {
      return res.status(409).json({
        error: 'That payment reference does not belong to this order.',
        code: 'REFERENCE_MISMATCH'
      });
    }
    if (order.status === 'cancelled') {
      return res.status(409).json({
        error: 'This order was cancelled and cannot be paid.',
        code: 'ORDER_CANCELLED'
      });
    }
    if (order.payment_status === 'paid') {
      return res.json({
        status: 'paid',
        order_id: order.id,
        total: order.total,
        currency: order.currency,
        paid_at: order.paid_at || null
      });
    }

    const verified = await payments.verifyTransaction(reference);
    if (!verified) {
      return res.json({
        status: 'pending',
        order_id: order.id,
        error: 'The payment provider has not confirmed this payment yet.'
      });
    }
    if (verified.reference && verified.reference !== reference) {
      throw new Error('Paystack answered for a different transaction reference');
    }

    const outcome = await settlePayment(verified, order, reference);

    if (outcome.outcome === 'paid') {
      const settlement = outcome.settlement || {};
      if (settlement.status === 'paid' || settlement.status === 'already_paid') {
        return res.json({
          status: 'paid',
          order_id: order.id,
          total: order.total,
          currency: order.currency,
          paid_at: settlement.paid_at || order.paid_at || null
        });
      }
      if (settlement.status === 'cancelled') {
        return res.status(409).json({
          status: 'failed',
          error: 'This order was cancelled and cannot be paid.',
          code: 'ORDER_CANCELLED'
        });
      }
      if (settlement.status !== 'amount_mismatch' && settlement.status !== 'currency_mismatch') {
        console.error('Unexpected settlement result:', settlement);
      }
      return res.status(409).json({
        status: 'failed',
        error: `The payment could not be matched to this order. Please contact us quoting reference ${reference}.`,
        code: 'PAYMENT_MISMATCH'
      });
    }

    if (outcome.outcome === 'mismatch') {
      console.error('Payment amount/currency mismatch before settlement', { reference });
      return res.status(409).json({
        status: 'failed',
        error: `The payment could not be matched to this order. Please contact us quoting reference ${reference}.`,
        code: 'PAYMENT_MISMATCH'
      });
    }

    // 'failed' or 'pending': nothing was settled and the order stays unpaid.
    res.json({
      status: outcome.outcome === 'failed' ? 'failed' : 'pending',
      order_id: order.id,
      error: outcome.reason
    });
  } catch (error) {
    if (isGatewayError(error)) return paymentGatewayFailed(res, error);
    fail(res, error, 'The payment could not be verified.');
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
    res.json(await orders.listOrdersForUser(req.params.userId));
  } catch (error) {
    fail(res, error);
  }
});

// Own orders, no id needed
app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    res.json(await orders.listOrdersForUser(req.caller.user.id));
  } catch (error) {
    fail(res, error);
  }
});

// Whether the caller may review this product. The product page asks first so the
// review form only appears for customers who received the item.
app.get('/api/products/:productId/review-eligibility', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.productId)) {
      return res.status(400).json({ error: 'productId must be a UUID' });
    }
    res.json(await reviewOps.reviewEligibility(req.caller.user.id, req.params.productId));
  } catch (error) {
    fail(res, error);
  }
});

// Create a review as the caller. Validates the body, gates on a delivered
// order and derives reviewer_name + verified_purchase server-side
// (reviews.createReview) - the values sent for them are ignored.
app.post('/api/reviews', requireAuth, async (req, res) => {
  try {
    res.status(201).json(await reviewOps.createReview(actorFor(req), req.body || {}));
  } catch (error) {
    fail(res, error);
  }
});

app.get('/api/products/:productId/reviews', optionalAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.productId)) {
      return res.status(400).json({ error: 'productId must be a UUID' });
    }
    res.json(await reviewOps.listReviews(req.params.productId));
  } catch (error) {
    fail(res, error);
  }
});

// ---------------------------------------------------------------------------
// Landing page content (public read, admin write)
// ---------------------------------------------------------------------------

const DEFAULT_LANDING_CONTENT = {
  hero_media_type: 'video',
  hero_eyebrow: 'Bedding & Interiors',
  hero_title: 'Sleep better,\nlive beautifully.',
  hero_description:
    'Premium Egyptian cotton sheets, duvets, pillows and towels — crafted to last a lifetime.',
  hero_primary_cta_label: 'Shop the collection',
  hero_primary_cta_href: '/#products',
  hero_secondary_cta_label: 'Size guide',
  hero_secondary_cta_href: '/size-guide',
  hero_video_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359010/3.mp4',
  hero_video_poster_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359010/3.jpg',
  hero_image_url:
    'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=900&fit=crop',
  hero_image_alt: 'AffordableComfort hero',
  featured_heading: 'Best of Sale',
  banner_image_url:
    'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=500&fit=crop',
  banner_image_alt: 'AffordableComfort lifestyle',
  banner_eyebrow: 'Bedding & interiors',
  banner_title: "Everything you need for a better night's sleep.",
  banner_description:
    'Egyptian cotton sheet sets, duvets, pillows and towels — made to be washed and used for years.',
  category_heading: 'Shop by Category',
  video_heading: 'Wrap yourself in\nsomething beautiful.',
  video_description:
    'Discover our latest arrivals — from cloud-soft duvets to spa-quality towels.',
  video_cta_label: 'Shop now',
  video_cta_href: '/#products',
  video_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359016/1.mp4',
  video_poster_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359016/1.jpg'
};

const LANDING_CONTENT_FIELDS = [
  'hero_media_type',
  'hero_eyebrow', 'hero_title', 'hero_description',
  'hero_primary_cta_label', 'hero_primary_cta_href',
  'hero_secondary_cta_label', 'hero_secondary_cta_href',
  'hero_video_url', 'hero_video_poster_url', 'hero_image_url', 'hero_image_alt',
  'featured_heading',
  'banner_image_url', 'banner_image_alt', 'banner_eyebrow', 'banner_title', 'banner_description',
  'category_heading',
  'video_heading', 'video_description', 'video_cta_label', 'video_cta_href',
  'video_url', 'video_poster_url'
];

const LANDING_TEXT_LIMITS = {
  hero_eyebrow: 80,
  hero_title: 160,
  hero_description: 600,
  hero_primary_cta_label: 60,
  hero_primary_cta_href: 500,
  hero_secondary_cta_label: 60,
  hero_secondary_cta_href: 500,
  hero_video_url: 2000,
  hero_video_poster_url: 2000,
  hero_image_url: 2000,
  hero_image_alt: 200,
  featured_heading: 120,
  banner_image_url: 2000,
  banner_image_alt: 200,
  banner_eyebrow: 80,
  banner_title: 160,
  banner_description: 600,
  category_heading: 120,
  video_heading: 160,
  video_description: 600,
  video_cta_label: 60,
  video_cta_href: 500,
  video_url: 2000,
  video_poster_url: 2000
};

const LANDING_ASSET_URL_FIELDS = new Set([
  'hero_video_url',
  'hero_video_poster_url',
  'hero_image_url',
  'banner_image_url',
  'video_url',
  'video_poster_url'
]);

const LANDING_LINK_FIELDS = new Set([
  'hero_primary_cta_href',
  'hero_secondary_cta_href',
  'video_cta_href'
]);

function isSafeAssetUrl(value) {
  return /^https?:\/\/[^\s]+$/i.test(value) || /^\/(?!\/)[^\s]*$/.test(value);
}

function isSafeLinkHref(value) {
  return (
    /^(https?:\/\/|mailto:|tel:)[^\s]+$/i.test(value) ||
    /^#[A-Za-z0-9_-]*$/.test(value) ||
    /^\/(?!\/)[^\s]*$/.test(value)
  );
}

// Partial update parser: only supplied keys are returned. Text is trimmed and
// capped, media fields must be http(s) URLs or root-relative paths, and CTA
// links must not be able to smuggle in a dangerous scheme such as javascript:.
function parseLandingContentPayload(body) {
  const payload = {};

  for (const field of LANDING_CONTENT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const raw = body[field];
    if (raw === undefined) continue;
    if (raw !== null && typeof raw === 'object') {
      return { error: `${field} must be text` };
    }

    let value = raw === null ? '' : String(raw);
    value = value.replace(/\r\n?/g, '\n').trim();

    const limit = field === 'hero_media_type' ? 5 : LANDING_TEXT_LIMITS[field];
    if (limit && value.length > limit) {
      return { error: `${field} must be ${limit} characters or fewer` };
    }

    if (field === 'hero_media_type') {
      if (value !== 'image' && value !== 'video') {
        return { error: 'hero_media_type must be image or video' };
      }
    } else if (LANDING_ASSET_URL_FIELDS.has(field)) {
      if (value && !isSafeAssetUrl(value)) {
        return { error: `${field} must be an http(s) URL or a root-relative path` };
      }
    } else if (LANDING_LINK_FIELDS.has(field)) {
      if (value && !isSafeLinkHref(value)) {
        return {
          error: `${field} must be an http(s), mailto or tel URL, an anchor or a root-relative path`
        };
      }
    }

    payload[field] = value;
  }

  return { payload };
}

// Fills in defaults for a missing row or null columns so the storefront and
// admin form always receive a complete object.
function withLandingDefaults(row) {
  const result = { ...DEFAULT_LANDING_CONTENT };
  if (row && typeof row === 'object') {
    for (const field of LANDING_CONTENT_FIELDS) {
      if (row[field] !== null && row[field] !== undefined) result[field] = row[field];
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Delivery settings (public read, admin write)
// ---------------------------------------------------------------------------
// The defaults and the row normaliser live in order-rules.js next to the fee
// rule itself, so the read, the cart quote and order pricing share one
// definition (DEFAULT_DELIVERY_SETTINGS / withDeliverySettings imported above).

const MAX_MONEY = 99999999.99;

// Partial update. Fees must be zero or more; thresholds must be greater than
// zero and can be cleared (null/empty) to disable free delivery.
function parseDeliverySettingsPayload(body) {
  const payload = {};

  for (const field of DELIVERY_SETTINGS_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const raw = body[field];
    if (raw === undefined) continue;

    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      if (field.endsWith('_threshold')) {
        payload[field] = null;
        continue;
      }
      return { error: `${field} is required` };
    }
    if (typeof raw === 'boolean' || typeof raw === 'object') {
      return { error: `${field} must be a number` };
    }

    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      return { error: `${field} must be a number of zero or more` };
    }
    if (value > MAX_MONEY) {
      return { error: `${field} is too large` };
    }
    if (field.endsWith('_threshold') && value <= 0) {
      return { error: `${field} must be greater than zero` };
    }
    payload[field] = Math.round(value * 100) / 100;
  }

  return { payload };
}

// Public so the cart and checkout can show the current delivery fee.
app.get('/api/delivery-settings', async (req, res) => {
  try {
    res.json(withDeliverySettings(await catalog.getStoreSettings()));
  } catch (error) {
    fail(res, error);
  }
});

app.get('/api/admin/delivery-settings', requireAdmin, async (req, res) => {
  try {
    res.json(withDeliverySettings(await catalog.getStoreSettings()));
  } catch (error) {
    fail(res, error);
  }
});

app.put('/api/admin/delivery-settings', requireAdmin, async (req, res) => {
  try {
    const { payload, error: parseError } = parseDeliverySettingsPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });
    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    res.json(withDeliverySettings(await catalog.saveStoreSettings(payload)));
  } catch (error) {
    fail(res, error);
  }
});

// Public landing copy. Read with the API's own database connection; no login
// needed.
app.get('/api/landing-content', async (req, res) => {
  try {
    res.json(withLandingDefaults(await catalog.getLandingContent()));
  } catch (error) {
    fail(res, error);
  }
});

// One optional image per editable slot. Files go to the same public
// product-images bucket under a "landing-*" folder, so existing storage
// policies apply without another bucket to create.
const LANDING_UPLOAD = upload.fields([
  { name: 'hero_image', maxCount: 1 },
  { name: 'hero_poster', maxCount: 1 },
  { name: 'banner_image', maxCount: 1 },
  { name: 'video_poster', maxCount: 1 }
]);

async function uploadLandingImage(storage, file, kind) {
  return uploadToBucket(storage, file, `landing-${kind}`);
}

app.get('/api/admin/landing-content', requireAdmin, async (req, res) => {
  try {
    res.json(withLandingDefaults(await catalog.getLandingContent()));
  } catch (error) {
    fail(res, error);
  }
});

// Update the singleton landing page row. Text fields are validated above;
// uploaded files override the matching *_url column. Unknown keys are ignored.
app.put('/api/admin/landing-content', requireAdmin, LANDING_UPLOAD, async (req, res) => {
  try {
    const { payload, error: parseError } = parseLandingContentPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });

    const files = req.files || {};
    const uploads = [
      ['hero_image', 'hero_image_url', 'hero-image'],
      ['hero_poster', 'hero_video_poster_url', 'hero-poster'],
      ['banner_image', 'banner_image_url', 'banner'],
      ['video_poster', 'video_poster_url', 'video-poster']
    ];
    const uploadedUrls = [];
    for (const [field, column, kind] of uploads) {
      const file = files[field] && files[field][0];
      if (file) {
        const url = await uploadLandingImage(req.storage, file, kind);
        payload[column] = url;
        uploadedUrls.push(url);
      }
    }

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    // One upsert for the whole singleton row; if it fails the files uploaded
    // above are removed again so a failed save leaves nothing behind.
    let saved;
    try {
      saved = await catalog.saveLandingContent(payload);
    } catch (error) {
      await removeUploadedObjects(req.storage, uploadedUrls);
      throw error;
    }

    res.json(withLandingDefaults(saved));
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

// ---------------------------------------------------------------------------
// Categories (admin write)
// ---------------------------------------------------------------------------
// The admin product form lists the shop's categories and, when none of them fit
// a new product, lets the admin type a new one. Products reference categories by
// id, so the row created here is immediately usable by the product being saved.
// Shopify draws the same line: its Category picker is a fixed standard taxonomy
// you cannot extend, while the shop-owned fields (Product type, Tags) are free
// text you can add to as you go. This shop's categories are its own, so the
// picker itself is extensible. The slug (the /category/<slug> URL) is derived
// from the name in catalog.createCategory.
app.post('/api/admin/categories', requireAdmin, async (req, res) => {
  try {
    const { name, slug, description } = req.body || {};
    const created = await catalog.createCategory({ name, slug, description });
    res.status(201).json(created);
  } catch (error) {
    fail(res, error);
  }
});

const PRODUCT_FIELDS = [
  'name', 'slug', 'category_id', 'brand', 'sku', 'description',
  'short_description', 'material', 'thread_count', 'size', 'color',
  'pattern', 'price', 'currency', 'compare_at_price', 'stock_quantity',
  'low_stock_threshold', 'is_active', 'is_featured', 'show_on_homepage',
  'care_instructions', 'image_url', 'color_variants'
];
const DECIMAL_FIELDS = ['price', 'compare_at_price'];
const INTEGER_FIELDS = ['thread_count', 'stock_quantity', 'low_stock_threshold'];
const BOOLEAN_FIELDS = ['is_active', 'is_featured', 'show_on_homepage'];
// Only the fields a product card, the catalogue and the homepage cannot do
// without. Everything else (description, size, colour, material, care, photos)
// is optional and simply omitted from the storefront when blank.
const REQUIRED_ON_CREATE = ['name', 'slug', 'brand', 'price'];
const HOMEPAGE_SECTIONS = ['best_of_sale', 'new_trending', 'shop_the_look'];

const MAX_COLOR_VARIANTS = 8;
const COLOR_NAME_MAX = 40;
const COLOR_HEX_PATTERN = /^#[0-9a-f]{6}$/i;
const NEW_GALLERY_REF_PATTERN = /^new-gallery:(\d+)$/;

// Normalises the colour swatches a product card can show. Admin UI sends
// image_ref placeholders ("hero", "gallery:<uuid>", "new-gallery:<index>") so a
// colour can be tagged to a photo uploaded in the same request; the product
// routes resolve those to final URLs after upload. Plain API callers can send
// image_url directly instead.
function parseColorVariants(raw) {
  if (raw === '' || raw === null) return { variants: [] };

  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return { error: 'color_variants must be valid JSON' };
    }
  }
  if (!Array.isArray(list)) return { error: 'color_variants must be an array' };
  if (list.length > MAX_COLOR_VARIANTS) {
    return { error: `color_variants must have ${MAX_COLOR_VARIANTS} items or fewer` };
  }

  const seen = new Set();
  const variants = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Each colour variant must be an object' };
    }

    const name = String(item.name ?? '').trim();
    if (!name) return { error: 'Each colour variant needs a name' };
    if (name.length > COLOR_NAME_MAX) {
      return { error: `Colour names must be ${COLOR_NAME_MAX} characters or fewer` };
    }
    const key = name.toLowerCase();
    if (seen.has(key)) return { error: `Duplicate colour name: ${name}` };
    seen.add(key);

    const rawHex = item.hex === null || item.hex === undefined ? '' : String(item.hex).trim();
    if (rawHex && !COLOR_HEX_PATTERN.test(rawHex)) {
      return { error: `Colour "${name}" needs a #rrggbb hex code` };
    }

    const rawRef =
      item.image_ref === null || item.image_ref === undefined ? '' : String(item.image_ref).trim();
    let imageRef = null;
    if (rawRef === 'hero') {
      imageRef = 'hero';
    } else if (rawRef.startsWith('gallery:')) {
      const id = rawRef.slice('gallery:'.length);
      if (!isUuid(id)) return { error: `Colour "${name}" has an invalid image reference` };
      imageRef = `gallery:${id}`;
    } else if (NEW_GALLERY_REF_PATTERN.test(rawRef)) {
      imageRef = rawRef;
    } else if (rawRef) {
      return { error: `Colour "${name}" has an invalid image reference` };
    }

    const rawUrl =
      item.image_url === null || item.image_url === undefined ? '' : String(item.image_url).trim();
    if (rawUrl && !isSafeAssetUrl(rawUrl)) {
      return { error: `Colour "${name}" image_url must be an http(s) URL or a root-relative path` };
    }

    variants.push({
      name,
      hex: rawHex ? rawHex.toLowerCase() : null,
      image_ref: imageRef,
      image_url: rawUrl || null
    });
  }

  return { variants };
}

// Checks that every image_ref points at a photo this request can resolve. Run
// before uploading or inserting so a bad reference cannot leave orphan files or
// a partially created product.
function validateColorVariantRefs(variants, { hasHero, galleryIds, galleryCount }) {
  for (const variant of variants || []) {
    if (!variant.image_ref) continue;
    if (variant.image_ref === 'hero') {
      if (!hasHero) {
        return `Colour "${variant.name}" is tagged to a main photo that does not exist`;
      }
    } else if (variant.image_ref.startsWith('gallery:')) {
      const id = variant.image_ref.slice('gallery:'.length);
      if (!galleryIds || !galleryIds.has(id)) {
        return `Colour "${variant.name}" is tagged to a gallery photo that does not exist`;
      }
    } else if (variant.image_ref.startsWith('new-gallery:')) {
      const match = NEW_GALLERY_REF_PATTERN.exec(variant.image_ref);
      const index = match ? Number(match[1]) : -1;
      if (!Number.isInteger(index) || index < 0 || index >= galleryCount) {
        return `Colour "${variant.name}" is tagged to a photo that was not uploaded`;
      }
    }
  }
  return null;
}

// Turns image_ref placeholders into the final URLs stored in products.color_variants.
function resolveColorVariantImages(variants, { heroUrl, galleryById, uploadedGalleryUrls }) {
  const resolved = [];
  for (const variant of variants || []) {
    let imageUrl = variant.image_url || null;
    if (variant.image_ref === 'hero') {
      if (!heroUrl) {
        return { error: `Colour "${variant.name}" is tagged to a main photo that does not exist` };
      }
      imageUrl = heroUrl;
    } else if (variant.image_ref && variant.image_ref.startsWith('gallery:')) {
      const id = variant.image_ref.slice('gallery:'.length);
      imageUrl = (galleryById && galleryById.get(id)) || null;
      if (!imageUrl) {
        return {
          error: `Colour "${variant.name}" is tagged to a gallery photo that does not exist`
        };
      }
    } else if (variant.image_ref && variant.image_ref.startsWith('new-gallery:')) {
      const index = Number(variant.image_ref.slice('new-gallery:'.length));
      imageUrl = uploadedGalleryUrls[index] || null;
      if (!imageUrl) {
        return { error: `Colour "${variant.name}" is tagged to a photo that was not uploaded` };
      }
    }
    resolved.push({ name: variant.name, hex: variant.hex, image_url: imageUrl });
  }
  return { variants: resolved };
}

// Builds an update/insert payload from the keys that were actually supplied,
// so a PATCH-style request never nulls out fields the admin did not send.
function parseProductPayload(body) {
  const payload = {};

  for (const field of PRODUCT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const raw = body[field];
    if (raw === undefined) continue;

    if (field === 'color_variants') {
      const parsed = parseColorVariants(raw);
      if (parsed.error) return parsed;
      payload.color_variants = parsed.variants;
      continue;
    }

    if (field === 'currency') {
      const currency = String(raw ?? '').trim().toUpperCase();
      if (!SUPPORTED_CURRENCIES.includes(currency)) {
        return { error: `currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}` };
      }
      payload.currency = currency;
      continue;
    }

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

// Validates the homepage placement list sent by the admin form. Accepts a JSON
// string (multipart form) or a real array (JSON API callers). Duplicates are
// removed and the section names must match the database check constraint.
function parseHomepageSections(raw) {
  if (raw === '' || raw === null) return { sections: [] };

  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return { error: 'homepage_sections must be valid JSON' };
    }
  }
  if (!Array.isArray(list)) return { error: 'homepage_sections must be an array' };

  const sections = [];
  for (const item of list) {
    const section = String(item ?? '').trim();
    if (!HOMEPAGE_SECTIONS.includes(section)) {
      return {
        error: `homepage_sections must contain only: ${HOMEPAGE_SECTIONS.join(', ')}`
      };
    }
    if (!sections.includes(section)) sections.push(section);
  }
  return { sections };
}

function suppliedHomepageSections(body) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, 'homepage_sections')) {
    return { supplied: false, sections: [] };
  }
  const parsed = parseHomepageSections(body.homepage_sections);
  if (parsed.error) return { supplied: true, error: parsed.error };
  return { supplied: true, sections: parsed.sections };
}

function sanitizeFileName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '-').slice(-80);
}

// Uploads with the admin's own JWT. Storage RLS checks is_admin(), so this
// works without the service_role key that used to be required here. Storage is
// not the database and cannot join a transaction: the files are uploaded first
// and removed again (removeUploadedObjects) if the database write then fails.
async function uploadToBucket(storage, file, folder) {
  const base = String(folder || 'general')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-');
  const path = `${base}/${Date.now()}-${sanitizeFileName(file.originalname || 'image')}`;

  const { data, error } = await storage.storage
    .from('product-images')
    .upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
  if (error) throw error;

  const { data: urlData } = storage.storage.from('product-images').getPublicUrl(data.path);
  return urlData.publicUrl;
}

function uploadProductImage(storage, file, slug) {
  return uploadToBucket(storage, file, slug || 'product');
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

// Removes Storage objects a request uploaded when the database write they
// belonged to did not happen. Best effort: a leftover file is harmless, and a
// failure here must not mask the real error.
async function removeUploadedObjects(storage, urls) {
  const paths = (urls || []).map(storagePathFromPublicUrl).filter(Boolean);
  if (paths.length === 0) return;
  try {
    const { error } = await storage.storage.from('product-images').remove(paths);
    if (error) console.error('Storage cleanup failed:', error.message);
  } catch (error) {
    console.error('Storage cleanup failed:', error && error.message);
  }
}

// All products, including inactive ones, with an optional name/sku search.
app.get('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    res.json(withProductSections(await catalog.listProductsForAdmin({ search: req.query.search })));
  } catch (error) {
    fail(res, error);
  }
});

// Create a product, optionally with an image (`image`) and gallery photos
// (`images`, up to six files). The files go to Supabase Storage with the admin's
// own JWT; the product row, its homepage placements and its gallery rows are
// written together in one transaction (catalog.createProduct). If that write
// fails, the uploaded files are removed again.
app.post('/api/admin/products', requireAdmin, PRODUCT_UPLOAD, async (req, res) => {
  try {
    const { payload, error: parseError } = parseProductPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });

    const sectionInput = suppliedHomepageSections(req.body || {});
    if (sectionInput.error) return res.status(400).json({ error: sectionInput.error });

    for (const field of REQUIRED_ON_CREATE) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    const colorVariants = payload.color_variants;
    if (colorVariants !== undefined) delete payload.color_variants;

    const { primary, gallery } = uploadedFiles(req);
    const refError = validateColorVariantRefs(colorVariants || [], {
      hasHero: Boolean(primary),
      galleryIds: new Set(),
      galleryCount: gallery.length
    });
    if (refError) return res.status(400).json({ error: refError });

    const uploadedUrls = [];
    const uploadFile = async (file, folder) => {
      const url = await uploadProductImage(req.storage, file, folder);
      uploadedUrls.push(url);
      return url;
    };

    const primaryUrl = primary ? await uploadFile(primary, payload.slug) : null;
    const galleryUrls = [];
    for (const file of gallery) {
      galleryUrls.push(await uploadFile(file, payload.slug));
    }

    if (colorVariants && colorVariants.length) {
      const resolved = resolveColorVariantImages(colorVariants, {
        heroUrl: primaryUrl,
        galleryById: new Map(),
        uploadedGalleryUrls: galleryUrls
      });
      if (resolved.error) {
        await removeUploadedObjects(req.storage, uploadedUrls);
        return res.status(400).json({ error: resolved.error });
      }
      payload.color_variants = resolved.variants;
    }

    let created;
    try {
      created = await catalog.createProduct({
        payload,
        sections: sectionInput.supplied ? sectionInput.sections : undefined,
        primaryUrl,
        galleryUrls
      });
    } catch (error) {
      await removeUploadedObjects(req.storage, uploadedUrls);
      throw error;
    }

    const full = await catalog.getProductById(created.id);
    res.status(201).json(withProductSections([full || created])[0]);
  } catch (error) {
    fail(res, error);
  }
});

// Update a product. Partial update: only supplied keys change. An `image` file
// replaces the hero photo; `images` files are appended to the gallery. The
// product row, its placements and its gallery rows are written in one
// transaction (catalog.updateProduct); uploaded files are removed again if that
// write fails.
app.put('/api/admin/products/:id', requireAdmin, PRODUCT_UPLOAD, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Product id must be a UUID' });
    }
    const { payload, error: parseError } = parseProductPayload(req.body || {});
    if (parseError) return res.status(400).json({ error: parseError });

    const sectionInput = suppliedHomepageSections(req.body || {});
    if (sectionInput.error) return res.status(400).json({ error: sectionInput.error });

    const colorVariants = payload.color_variants;
    if (colorVariants !== undefined) delete payload.color_variants;

    const existing = await catalog.getProductBasics(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const { primary, gallery } = uploadedFiles(req);
    const uploadSlug = payload.slug || existing.slug || existing.id;

    // Existing gallery rows are needed to resolve "gallery:<uuid>" colour tags.
    const galleryById = new Map();
    if (
      colorVariants !== undefined &&
      colorVariants.some(
        (variant) => variant.image_ref && variant.image_ref.startsWith('gallery:')
      )
    ) {
      for (const image of await catalog.listProductImages(existing.id)) {
        galleryById.set(image.id, image.url);
      }
    }

    const refError = validateColorVariantRefs(colorVariants || [], {
      hasHero: Boolean(primary) || Boolean(existing.image_url),
      galleryIds: new Set(galleryById.keys()),
      galleryCount: gallery.length
    });
    if (refError) return res.status(400).json({ error: refError });

    // Upload after the existence check so a bad id cannot leave files behind.
    const uploadedUrls = [];
    const uploadFile = async (file) => {
      const url = await uploadProductImage(req.storage, file, uploadSlug);
      uploadedUrls.push(url);
      return url;
    };
    let primaryUrl = null;
    if (primary) {
      primaryUrl = await uploadFile(primary);
      payload.image_url = primaryUrl;
    }
    const galleryUrls = [];
    for (const file of gallery) {
      galleryUrls.push(await uploadFile(file));
    }

    if (colorVariants !== undefined) {
      const resolved = colorVariants.length
        ? resolveColorVariantImages(colorVariants, {
            heroUrl: primaryUrl || existing.image_url,
            galleryById,
            uploadedGalleryUrls: galleryUrls
          })
        : { variants: [] };
      if (resolved.error) {
        await removeUploadedObjects(req.storage, uploadedUrls);
        return res.status(400).json({ error: resolved.error });
      }
      payload.color_variants = resolved.variants;
    }

    if (
      Object.keys(payload).length === 0 &&
      galleryUrls.length === 0 &&
      !sectionInput.supplied
    ) {
      await removeUploadedObjects(req.storage, uploadedUrls);
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    try {
      await catalog.updateProduct(existing.id, {
        payload,
        sections: sectionInput.supplied ? sectionInput.sections : undefined,
        primaryUrl,
        galleryUrls
      });
    } catch (error) {
      await removeUploadedObjects(req.storage, uploadedUrls);
      throw error;
    }

    const full = await catalog.getProductById(existing.id);
    res.json(withProductSections([full])[0]);
  } catch (error) {
    fail(res, error);
  }
});

// Delete a product. product_images, cart_items and reviews cascade; order_items
// keep their row with product_id set to null (see schema.sql) and still show
// the name, photo and price the customer bought, because every line snapshots
// the product at checkout (orders.js). The row delete and its child rows are one
// transaction (catalog.deleteProduct); the Storage files are cleaned up
// afterwards, best effort - except the photo an order line snapped up, which
// that line still renders.
app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'Product id must be a UUID' });
    }

    const removed = await catalog.deleteProduct(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Product not found' });

    // Best effort: remove the files too. The rows are gone either way. A photo
    // an order line snapshotted at checkout is kept - the line renders that URL
    // and would show a broken image if the object disappeared - while the rest
    // of the product's photos (the gallery and colour swatches no order refers
    // to) are removed, so no file is left in the bucket that nothing points at.
    const keep = new Set(removed.orderPhotoUrls);
    const urls = new Set([...removed.imageUrls, removed.product.image_url].filter(Boolean));
    for (const url of keep) urls.delete(url);
    await removeUploadedObjects(req.storage, [...urls]);

    res.json({ success: true, id: removed.product.id });
  } catch (error) {
    fail(res, error);
  }
});

// Remove one gallery photo from a product and its Storage object - unless an
// order line snapshotted that exact photo URL at checkout, in which case the
// file stays so the customer's order keeps its picture.
app.delete('/api/admin/products/:id/images/:imageId', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id) || !isUuid(req.params.imageId)) {
      return res.status(400).json({ error: 'Product id and image id must be UUIDs' });
    }

    const removed = await catalog.deleteProductImage(req.params.id, req.params.imageId);
    if (!removed) return res.status(404).json({ error: 'Image not found' });

    // The row is gone either way; the file is only removed when no order line
    // points at it (see the product delete route above for the same rule).
    if (removed.orderedLines === 0) await removeUploadedObjects(req.storage, [removed.url]);

    res.json({ success: true, id: removed.id });
  } catch (error) {
    fail(res, error);
  }
});

// All orders, any customer
app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  try {
    res.json(await orders.listAllOrders({ status: req.query.status, limit: req.query.limit }));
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

    // The status change and the stock it releases are one transaction
    // (orders.setOrderStatus): cancelling an order that still holds stock puts
    // the units back in the same commit, exactly once.
    const updated = await orders.setOrderStatus(req.params.id, updates);
    if (!updated) return res.status(404).json({ error: 'Order not found' });

    res.json(updated);
  } catch (error) {
    fail(res, error);
  }
});

// ---------------------------------------------------------------------------
// Admin user management
// ---------------------------------------------------------------------------
// Emails, confirmation state and the app_metadata role live in auth.users, which
// the API never touches directly: its app_api role cannot reach the auth schema.
// Reads go through public.account_directory and role writes through
// public.account_roles, both postgres-owned views (accounts.js, schema.sql).
// Every route here is behind requireAdmin, which checks the signed app_metadata
// claim before any query runs.
const USER_ROLES = ['customer', 'admin'];

// All accounts, newest first, with profile details, account status and how
// many orders each customer has placed. Optional ?search= matches email, name
// or phone (case-insensitive substring, matched with position() in SQL so
// `%` and `_` are literal characters).
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    res.json(await accounts.listUsers({ search: search || null }));
  } catch (error) {
    fail(res, error);
  }
});

// One account with everything they have done: profile, orders (with items and
// products) and reviews.
app.get('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'User id must be a UUID' });
    }
    const [accountRows, profile, customerOrders, customerReviews] = await Promise.all([
      accounts.listUsers({ userId: req.params.id }),
      accounts.getProfile(req.params.id),
      orders.listOrdersForUser(req.params.id, { productShape: orders.PRODUCT_BRIEF }),
      accounts.reviewsForUser(req.params.id)
    ]);

    const account = accountRows[0];
    if (!account) return res.status(404).json({ error: 'User not found' });

    res.json({
      user: account,
      profile: profile || null,
      orders: customerOrders,
      reviews: customerReviews
    });
  } catch (error) {
    fail(res, error);
  }
});

// Edit a customer's profile details (name, phone, saved delivery address).
app.put('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'User id must be a UUID' });
    }
    const { updates, error: parseError } = parseProfilePayload(req.body);
    if (parseError) {
      return res.status(400).json({ error: parseError });
    }

    const updated = await accounts.updateProfile(req.params.id, updates);
    if (!updated) return res.status(404).json({ error: 'User profile not found' });
    res.json(updated);
  } catch (error) {
    fail(res, error);
  }
});

// Promote a customer to admin or demote an admin back to customer. app_metadata
// is what is_admin() reads in the RLS policies. The user must sign in again
// before the new claim reaches their token; a session already open keeps the
// old role until it expires.
app.put('/api/admin/users/:id/role', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'User id must be a UUID' });
    }
    const body = req.body || {};
    const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : '';
    if (!USER_ROLES.includes(role)) {
      return res.status(400).json({ error: `role must be one of: ${USER_ROLES.join(', ')}` });
    }
    if (req.params.id === req.caller.user.id && role !== 'admin') {
      return res.status(400).json({ error: 'You cannot remove your own admin role.' });
    }

    const result = await accounts.setUserRole(req.params.id, role);
    if (!result) return res.status(404).json({ error: 'User not found' });
    res.json(result);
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
        error: 'Too many images, or an unexpected file field.'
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
    console.log(`AffordableComfort API listening on port ${PORT}`);
    console.log('Database access: service-owned transactions over DATABASE_URL (db.js), RLS on the public key.');
  });
}

// The helpers are exported for unit tests (test/helpers.test.js) without
// changing what Vercel imports: api/index.js re-exports the Express app.
module.exports = app;
module.exports.helpers = {
  isUuid,
  isDatabaseUnavailable,
  cronRequestAuthorized,
  orderPaymentWindowMinutes,
  parseProfileAddress,
  parseProfilePayload,
  normalizeCurrency,
  SUPPORTED_CURRENCIES,
  parseProductPayload,
  parseHomepageSections,
  withProductSections,
  parseCatalogQuery,
  queryProductCatalogue,
  validateColorVariantRefs,
  resolveColorVariantImages,
  parseLandingContentPayload,
  withLandingDefaults,
  parseDeliverySettingsPayload,
  withDeliverySettings,
  storagePathFromPublicUrl,
  summarizeRatings,
  summarizeReviewEligibility: reviewOps.summarizeReviewEligibility,
  DEFAULT_LANDING_CONTENT,
  DEFAULT_DELIVERY_SETTINGS,
  POSTGREST_ORDER_STATUSES: ORDER_STATUSES,
  POSTGREST_PAYMENT_STATUSES: PAYMENT_STATUSES,
  // Service-layer helpers, re-exported so the unit tests can exercise the rules
  // without a server, a network or a database.
  ilikePattern: catalog.ilikePattern,
  deliveryFee: rules.deliveryFee,
  orderTotals: rules.orderTotals,
  roundMoney: rules.roundMoney,
  normalizeOrderCurrency: rules.normalizeOrderCurrency,
  currencyLabel: rules.currencyLabel,
  profileNamesFromUser: accounts.profileNamesFromUser,
  databaseSsl: db.databaseSsl,
  normalizeDatabaseUrl: db.normalizeDatabaseUrl,
  databaseConfigured: db.databaseConfigured,
  // Payment helpers (payments.js).
  paystackSecretKey: payments.paystackSecretKey,
  paystackConfigured: payments.paystackConfigured,
  supportedCurrencies: payments.supportedCurrencies,
  paymentChannels: payments.paymentChannels,
  storefrontUrl: payments.storefrontUrl,
  paymentCallbackUrl: payments.paymentCallbackUrl,
  toMinorUnits: payments.toMinorUnits,
  newPaymentReference: payments.newPaymentReference,
  paymentReferenceIsValid: payments.paymentReferenceIsValid,
  signatureIsValid: payments.signatureIsValid,
  normalizeGatewayData: payments.normalizeGatewayData,
  readVerifyResponse: payments.readVerifyResponse,
  parseWebhookEvent: payments.parseWebhookEvent,
  evaluatePayment: payments.evaluatePayment,
  mismatchNote: payments.mismatchNote,
  initializeTransaction: payments.initializeTransaction,
  verifyTransaction: payments.verifyTransaction,
  REFERENCE_PATTERN: payments.REFERENCE_PATTERN
};


