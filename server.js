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

// Supabase/PostgREST wording for "Postgres is unreachable or the project is
// paused", plus the transport failure supabase-js reports (status 0) when the
// fetch itself fails. Supabase Auth fails the same way ("Database error
// querying schema") because it needs Postgres too.
const DB_UNAVAILABLE_PATTERN =
  /not reachable|unreachable|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|PGRST00[0-3]|database error (querying|finding|deleting)|project is paused|has been paused|paused for inactivity|too many clients|timeout (expired|acquiring)/i;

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
// gets a stable message instead of raw Postgres/PostgREST text (which can leak
// table names, constraint names and SQL fragments). Error code 'P0001' is what
// the SQL functions raise on purpose, so its message is user-facing and passed
// through as-is. '42501' is Postgres insufficient_privilege - the admin SQL
// helpers raise it for non-admins. Responses that the client needs to tell
// apart carry a `code` next to the message; `error` stays the human wording.
function fail(res, error, fallback = 'Something went wrong. Please try again.') {
  const code = error && error.code;
  console.error(
    'API error:',
    (error && error.message) || error,
    code ? `(code ${code})` : ''
  );
  if (res.headersSent) return;
  if (isDatabaseUnavailable(error)) return databaseUnavailable(res);
  if (code === 'P0001') {
    return res.status(409).json({ error: error.message });
  }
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

// Public endpoints: works with or without a token. A logged-in admin gets a
// client that can also see inactive products; everyone else is plain anon.
async function optionalAuth(req, res, next) {
  try {
    const { caller, invalid, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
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
    const { caller, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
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
    const { caller, unavailable } = await resolveCaller(req);
    if (unavailable) return databaseUnavailable(res);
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
        'GET /api/landing-content'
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
const CURRENCY_LABELS = {
  NGN: 'Nigerian Naira (NGN)',
  USD: 'US Dollar (USD)'
};
const DEFAULT_CURRENCY = 'NGN';

function normalizeCurrency(value, fallback = DEFAULT_CURRENCY) {
  const code = String(value ?? '').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(code) ? code : fallback;
}

function productCurrency(product) {
  return normalizeCurrency(product && product.currency);
}

function currencyLabel(code) {
  const normalized = normalizeCurrency(code);
  return CURRENCY_LABELS[normalized] || normalized;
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
    const { data, error } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_sections (section)')
      .order('created_at', { ascending: false });
    if (error) throw error;

    const result = queryProductCatalogue(withProductSections(data || []), req.query);
    res.json({
      ...result,
      items: await attachProductRatings(req.db, result.items)
    });
  } catch (error) {
    fail(res, error);
  }
});

// Product detail
app.get('/api/products/:slug', optionalAuth, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*), product_sections (section)')
      .eq('slug', req.params.slug)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Product not found' });
    const [withSections] = withProductSections([data]);
    const [product] = await attachProductRatings(req.db, [withSections]);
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
    const { updates, error: parseError } = parseProfilePayload(req.body);
    if (parseError) {
      return res.status(400).json({ error: parseError });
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

// One cart, one currency. Adding a Dollar product to a Naira cart (or vice
// versa) would make the subtotal meaningless, so the add is rejected with a
// message the shopper can act on. create_order repeats the check in SQL because
// an admin can change a product's currency while it is already in a cart.
async function cartCurrencyProblem(db, userId, productId) {
  const [{ data: product, error: productError }, { data: rows, error: rowsError }] =
    await Promise.all([
      db.from('products').select('name, currency').eq('id', productId).maybeSingle(),
      db
        .from('cart_items')
        .select('product_id, products (name, currency)')
        .eq('user_id', userId)
    ]);
  if (productError) throw productError;
  if (rowsError) throw rowsError;
  if (!product) return null;

  const incoming = productCurrency(product);
  const existingCurrencies = Array.from(
    new Set(
      (rows || [])
        .map((row) => (row.products ? productCurrency(row.products) : null))
        .filter(Boolean)
    )
  );
  if (existingCurrencies.length === 0) return null;
  if (existingCurrencies.length > 1) {
    return {
      status: 409,
      error: 'Your cart has items in more than one currency. Remove items until all use the same currency.'
    };
  }
  const existing = existingCurrencies[0];
  if (existing === incoming) return null;
  return {
    status: 409,
    error: `Your cart is in ${currencyLabel(existing)}. Remove those items before adding a ${currencyLabel(incoming)} product.`
  };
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
// delivery-fee/tax rules, so the checkout page shows exactly what create_order
// will charge and no total is ever computed in the browser.
app.get('/api/cart/totals', requireAuth, async (req, res) => {
  try {
    const { data: rows, error } = await req.db
      .from('cart_items')
      .select('quantity, products (price, currency)')
      .eq('user_id', req.caller.user.id);
    if (error) throw error;

    const currencies = Array.from(
      new Set(
        (rows || [])
          .map((row) => (row.products ? productCurrency(row.products) : null))
          .filter(Boolean)
      )
    );
    if (currencies.length > 1) {
      return res.status(409).json({
        error:
          'Your cart has items in more than one currency. Remove items until all use the same currency before checking out.'
      });
    }
    const currency = currencies[0] || DEFAULT_CURRENCY;

    const subtotal = (rows || []).reduce((sum, row) => {
      const price = Number(row.products && row.products.price);
      return Number.isFinite(price) ? sum + price * row.quantity : sum;
    }, 0);

    const { data: totals, error: totalsError } = await req.db.rpc('order_totals', {
      p_subtotal: subtotal,
      p_currency: currency
    });
    if (totalsError) throw totalsError;
    res.json({ ...totals, currency });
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

    const currencyProblem = await cartCurrencyProblem(req.db, userId, product_id);
    if (currencyProblem) {
      return res.status(currencyProblem.status).json({ error: currencyProblem.error });
    }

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
// cart. Tax and delivery fee come from the database's own rules, never from the
// request body, and direct INSERT on orders/order_items is revoked.
app.post('/api/orders', requireAuth, async (req, res) => {
  try {
    const { items, delivery_address, billing_address, email, phone, payment_method, notes } =
      req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }
    if (
      !delivery_address ||
      typeof delivery_address !== 'object' ||
      Array.isArray(delivery_address)
    ) {
      return res.status(400).json({ error: 'delivery_address is required' });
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
      p_delivery_address: delivery_address,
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

// Collapses the caller's orders for one product into the two states the product
// page needs: may they review it now, or is a purchase still on its way? Only a
// delivered order counts, matching the verified_purchase badge the database
// trigger derives from delivered orders.
function summarizeReviewEligibility(orders) {
  const rows = Array.isArray(orders) ? orders.filter(Boolean) : [];
  const delivered = rows.some((order) => order.status === 'delivered');
  return { can_review: delivered, has_open_order: !delivered && rows.length > 0 };
}

// Orders that could make the caller eligible to review one product. Cancelled
// orders never count, and RLS already limits the rows to the caller's own.
async function reviewEligibilityFor(db, userId, productId) {
  const { data, error } = await db
    .from('orders')
    .select('id, status, order_items!inner(product_id)')
    .eq('user_id', userId)
    .eq('order_items.product_id', productId)
    .in('status', ['pending', 'processing', 'shipped', 'delivered']);
  if (error) throw error;
  return summarizeReviewEligibility(data);
}

// Whether the caller may review this product. The product page asks first so the
// review form only appears for customers who received the item.
app.get('/api/products/:productId/review-eligibility', requireAuth, async (req, res) => {
  try {
    if (!isUuid(req.params.productId)) {
      return res.status(400).json({ error: 'productId must be a UUID' });
    }
    res.json(await reviewEligibilityFor(req.db, req.caller.user.id, req.params.productId));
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

    // Reviews are purchase-gated: only a customer whose order for this product
    // has been delivered may review it. The same rule drives the product page,
    // which hides the review form until then.
    const eligibility = await reviewEligibilityFor(req.db, req.caller.user.id, product_id);
    if (!eligibility.can_review) {
      return res.status(403).json({
        error: 'You can review this product once an order for it has been delivered.'
      });
    }

    // reviewer_name and verified_purchase are derived server-side: the name from
    // the caller's token and the badge by the trg_reviews_server_fields trigger
    // from their delivered orders. Neither is trusted from the request body.
    // Never derive the public display name from the user's email address.
    const metadata = req.caller.user.user_metadata || {};
    const reviewerName =
      [metadata.first_name, metadata.last_name].filter(Boolean).join(' ') ||
      metadata.full_name ||
      metadata.name ||
      'Customer';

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

// Must match public.store_settings defaults in supabase/schema.sql.
const DEFAULT_DELIVERY_SETTINGS = {
  ngn_delivery_fee: 0,
  ngn_free_delivery_threshold: null,
  usd_delivery_fee: 9.99,
  usd_free_delivery_threshold: 150
};

const DELIVERY_SETTINGS_FIELDS = [
  'ngn_delivery_fee',
  'ngn_free_delivery_threshold',
  'usd_delivery_fee',
  'usd_free_delivery_threshold'
];

const MAX_MONEY = 99999999.99;

function withDeliverySettings(row) {
  const result = { ...DEFAULT_DELIVERY_SETTINGS };
  if (row && typeof row === 'object') {
    for (const field of DELIVERY_SETTINGS_FIELDS) {
      if (row[field] === undefined) continue;
      if (row[field] === null) {
        // A cleared threshold must stay null; it disables free delivery.
        if (field.endsWith('_threshold')) result[field] = null;
        continue;
      }
      const value = Number(row[field]);
      if (Number.isFinite(value)) result[field] = value;
    }
  }
  return result;
}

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
    const { data, error } = await anonClient
      .from('store_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json(withDeliverySettings(data));
  } catch (error) {
    fail(res, error);
  }
});

app.get('/api/admin/delivery-settings', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('store_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json(withDeliverySettings(data));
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

    const { data: existing, error: existingError } = await req.db
      .from('store_settings')
      .select('id')
      .eq('id', 1)
      .maybeSingle();
    if (existingError) throw existingError;

    let saved;
    if (existing) {
      const { data, error } = await req.db
        .from('store_settings')
        .update(payload)
        .eq('id', 1)
        .select()
        .maybeSingle();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await req.db
        .from('store_settings')
        .insert({ id: 1, ...payload })
        .select()
        .maybeSingle();
      if (error) throw error;
      saved = data;
    }

    res.json(withDeliverySettings(saved));
  } catch (error) {
    fail(res, error);
  }
});

// Public landing copy. Read as anon through RLS; no login needed.
app.get('/api/landing-content', async (req, res) => {
  try {
    const { data, error } = await anonClient
      .from('landing_page_content')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json(withLandingDefaults(data));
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

async function uploadLandingImage(db, file, kind) {
  return uploadToBucket(db, file, `landing-${kind}`);
}

app.get('/api/admin/landing-content', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await req.db
      .from('landing_page_content')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json(withLandingDefaults(data));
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
    for (const [field, column, kind] of uploads) {
      const file = files[field] && files[field][0];
      if (file) payload[column] = await uploadLandingImage(req.db, file, kind);
    }

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    const { data: existing, error: existingError } = await req.db
      .from('landing_page_content')
      .select('id')
      .eq('id', 1)
      .maybeSingle();
    if (existingError) throw existingError;

    let saved;
    if (existing) {
      const { data, error } = await req.db
        .from('landing_page_content')
        .update(payload)
        .eq('id', 1)
        .select()
        .maybeSingle();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await req.db
        .from('landing_page_content')
        .insert({ id: 1, ...payload })
        .select()
        .maybeSingle();
      if (error) throw error;
      saved = data;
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

// Replaces a product's curated homepage placements. An empty list clears every
// placement; the mapping table has ON DELETE CASCADE for product deletion.
async function syncProductSections(db, productId, sections) {
  const { error: deleteError } = await db
    .from('product_sections')
    .delete()
    .eq('product_id', productId);
  if (deleteError) throw deleteError;

  if (!sections || sections.length === 0) return;
  const rows = sections.map((section, index) => ({
    product_id: productId,
    section,
    sort_order: index
  }));
  const { error: insertError } = await db.from('product_sections').insert(rows);
  if (insertError) throw insertError;
}

function sanitizeFileName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '-').slice(-80);
}

// Uploads with the admin's own JWT. Storage RLS checks is_admin(), so this
// works without the service_role key that used to be required here.
async function uploadToBucket(db, file, folder) {
  const base = String(folder || 'general')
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

function uploadProductImage(db, file, slug) {
  return uploadToBucket(db, file, slug || 'product');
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
    let query = req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*), product_sections (section)');
    if (req.query.search) {
      const pattern = ilikeValue(req.query.search);
      if (pattern) {
        query = query.or(`name.ilike.${pattern},sku.ilike.${pattern}`);
      }
    }
    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;
    res.json(withProductSections(data || []));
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

    // Insert first so a duplicate slug/sku fails before any file is uploaded.
    const { data: created, error } = await req.db
      .from('products')
      .insert(payload)
      .select()
      .maybeSingle();
    if (error) throw error;

    if (sectionInput.supplied) {
      try {
        await syncProductSections(req.db, created.id, sectionInput.sections);
      } catch (sectionError) {
        // Do not leave a half-created product behind when its placements fail.
        await req.db.from('products').delete().eq('id', created.id);
        throw sectionError;
      }
    }

    let primaryUrl = null;
    if (primary) {
      primaryUrl = await uploadProductImage(req.db, primary, payload.slug);
      const { error: imageError } = await req.db
        .from('products')
        .update({ image_url: primaryUrl })
        .eq('id', created.id);
      if (imageError) throw imageError;
      await setPrimaryImage(req.db, created.id, primaryUrl);
    }

    const galleryUrls = [];
    for (const file of gallery) {
      galleryUrls.push(await uploadProductImage(req.db, file, payload.slug));
    }
    if (galleryUrls.length) await addProductImages(req.db, created.id, galleryUrls);

    if (colorVariants && colorVariants.length) {
      const resolved = resolveColorVariantImages(colorVariants, {
        heroUrl: primaryUrl,
        galleryById: new Map(),
        uploadedGalleryUrls: galleryUrls
      });
      if (resolved.error) {
        await req.db.from('products').delete().eq('id', created.id);
        return res.status(400).json({ error: resolved.error });
      }
      const { error: variantsError } = await req.db
        .from('products')
        .update({ color_variants: resolved.variants })
        .eq('id', created.id);
      if (variantsError) throw variantsError;
    }

    const { data: full } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*), product_sections (section)')
      .eq('id', created.id)
      .maybeSingle();
    res.status(201).json(withProductSections([full || created])[0]);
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

    const sectionInput = suppliedHomepageSections(req.body || {});
    if (sectionInput.error) return res.status(400).json({ error: sectionInput.error });

    const colorVariants = payload.color_variants;
    if (colorVariants !== undefined) delete payload.color_variants;

    const { data: existing, error: existingError } = await req.db
      .from('products')
      .select('id, slug, image_url')
      .eq('id', req.params.id)
      .maybeSingle();
    if (existingError) throw existingError;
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
      const { data: images, error: imagesError } = await req.db
        .from('product_images')
        .select('id, url')
        .eq('product_id', existing.id);
      if (imagesError) throw imagesError;
      for (const image of images || []) galleryById.set(image.id, image.url);
    }

    const refError = validateColorVariantRefs(colorVariants || [], {
      hasHero: Boolean(primary) || Boolean(existing.image_url),
      galleryIds: new Set(galleryById.keys()),
      galleryCount: gallery.length
    });
    if (refError) return res.status(400).json({ error: refError });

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

    if (colorVariants !== undefined) {
      const resolved = colorVariants.length
        ? resolveColorVariantImages(colorVariants, {
            heroUrl: primaryUrl || existing.image_url,
            galleryById,
            uploadedGalleryUrls: galleryUrls
          })
        : { variants: [] };
      if (resolved.error) return res.status(400).json({ error: resolved.error });
      payload.color_variants = resolved.variants;
    }

    if (
      Object.keys(payload).length === 0 &&
      galleryUrls.length === 0 &&
      !sectionInput.supplied
    ) {
      return res.status(400).json({ error: 'No supported fields supplied' });
    }

    if (Object.keys(payload).length > 0) {
      const { error: updateError } = await req.db
        .from('products')
        .update(payload)
        .eq('id', existing.id);
      if (updateError) throw updateError;
    }

    if (sectionInput.supplied) {
      await syncProductSections(req.db, existing.id, sectionInput.sections);
    }

    if (primaryUrl) await setPrimaryImage(req.db, existing.id, primaryUrl);
    if (galleryUrls.length) await addProductImages(req.db, existing.id, galleryUrls);

    const { data: full, error: fullError } = await req.db
      .from('products')
      .select('*, categories (name, slug), product_images (*), product_sections (section)')
      .eq('id', existing.id)
      .maybeSingle();
    if (fullError) throw fullError;
    res.json(withProductSections([full])[0]);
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

// ---------------------------------------------------------------------------
// Admin user management
// ---------------------------------------------------------------------------
// Emails, confirmation state and the app_metadata role live in auth.users,
// which PostgREST cannot read. The API holds no service_role key, so the
// directory is read through public.admin_list_users() and roles are changed
// through public.admin_set_user_role(). Both are SECURITY DEFINER and check
// public.is_admin() inside SQL too, so a non-admin calling the RPC straight
// through PostgREST gets zero rows / an error instead of account data.
const USER_ROLES = ['customer', 'admin'];

// All accounts, newest first, with profile details, account status and how
// many orders each customer has placed. Optional ?search= matches email, name
// or phone (case-insensitive substring, matched with position() in SQL so
// `%` and `_` are literal characters).
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const { data, error } = await req.db.rpc('admin_list_users', {
      p_search: search || null,
      p_user_id: null
    });
    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    fail(res, error);
  }
});

// One account with everything they have done: profile, orders (with items and
// products) and reviews. Profiles and orders are read with the admin's own JWT
// so the admin RLS policies decide the rows; the RPC only adds the auth.users
// columns.
app.get('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'User id must be a UUID' });
    }
    const [accountResult, profileResult, ordersResult, reviewsResult] = await Promise.all([
      req.db.rpc('admin_list_users', { p_search: null, p_user_id: req.params.id }),
      req.db.from('profiles').select('*').eq('id', req.params.id).maybeSingle(),
      req.db
        .from('orders')
        .select('*, order_items (*, products (id, name, slug))')
        .eq('user_id', req.params.id)
        .order('created_at', { ascending: false }),
      req.db
        .from('reviews')
        .select('*, products (id, name, slug)')
        .eq('user_id', req.params.id)
        .order('created_at', { ascending: false })
    ]);
    if (accountResult.error) throw accountResult.error;
    if (profileResult.error) throw profileResult.error;
    if (ordersResult.error) throw ordersResult.error;
    if (reviewsResult.error) throw reviewsResult.error;

    const account = (accountResult.data || [])[0];
    if (!account) return res.status(404).json({ error: 'User not found' });

    res.json({
      user: account,
      profile: profileResult.data || null,
      orders: ordersResult.data || [],
      reviews: reviewsResult.data || []
    });
  } catch (error) {
    fail(res, error);
  }
});

// Edit a customer's profile details (name, phone, saved delivery address).
// The update runs as the admin against the profiles RLS policies, so the
// database - not just requireAdmin - is what proves the caller may write.
app.put('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ error: 'User id must be a UUID' });
    }
    const { updates, error: parseError } = parseProfilePayload(req.body);
    if (parseError) {
      return res.status(400).json({ error: parseError });
    }

    const { data, error } = await req.db
      .from('profiles')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'User profile not found' });
    res.json(data);
  } catch (error) {
    fail(res, error);
  }
});

// Promote a customer to admin or demote an admin back to customer. Goes
// through public.admin_set_user_role() because app_metadata lives in
// auth.users. The user must sign in again before the new claim reaches their
// token; a session already open keeps the old role until it expires.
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

    const { data, error } = await req.db.rpc('admin_set_user_role', {
      p_user_id: req.params.id,
      p_role: role
    });
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'User not found' });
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
    console.log('Database access: caller JWT only, RLS enforced, no service_role key.');
  });
}

// The helpers are exported for unit tests (test/helpers.test.js) without
// changing what Vercel imports: api/index.js re-exports the Express app.
module.exports = app;
module.exports.helpers = {
  isUuid,
  isDatabaseUnavailable,
  ilikeValue,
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
  summarizeReviewEligibility,
  DEFAULT_LANDING_CONTENT,
  DEFAULT_DELIVERY_SETTINGS,
  POSTGREST_ORDER_STATUSES: ORDER_STATUSES,
  POSTGREST_PAYMENT_STATUSES: PAYMENT_STATUSES
};


