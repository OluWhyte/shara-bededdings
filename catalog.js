// Catalogue access - products, images, sections, landing content and store
// settings. All SQL lives here so the routes stay HTTP-shaped.
//
// The queries return the same row shapes the PostgREST embeds used to
// (`products.*` + `categories {name, slug}` + `product_sections [{section}]` /
// `product_images [*]`), because the storefront's TypeScript types read them.

const db = require('./db');
const rules = require('./order-rules');

const DELIVERY_SETTINGS_COLUMNS = new Set(rules.DELIVERY_SETTINGS_FIELDS);

// Escapes free text for `ilike $1` (case-insensitive "contains"). `%`, `_` and
// `\` are made literal so a search for "50%" cannot turn into a wildcard.
function ilikePattern(term) {
  if (term === undefined || term === null) return null;
  const trimmed = String(term).slice(0, 100).trim();
  if (!trimmed) return null;
  return `%${trimmed.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

// products.* plus the category embed, the curated homepage placements and the
// gallery, in the shape the admin panel and the product page expect.
const PRODUCT_COLUMNS = `
  p.*,
  case when c.id is null then null
       else jsonb_build_object('name', c.name, 'slug', c.slug)
  end as categories,
  coalesce((
    select jsonb_agg(jsonb_build_object('section', ps.section) order by ps.sort_order, ps.section)
      from public.product_sections ps
     where ps.product_id = p.id
  ), '[]'::jsonb) as product_sections`;

const PRODUCT_IMAGES_COLUMN = `coalesce((
    select jsonb_agg(to_jsonb(pi) order by pi.sort_order, pi.created_at, pi.id)
      from public.product_images pi
     where pi.product_id = p.id
  ), '[]'::jsonb) as product_images`;

const PRODUCT_FROM = `
  from public.products p
  left join public.categories c on c.id = p.category_id`;

async function listCategories() {
  return db.query('select * from public.categories order by sort_order');
}

// Every product (active or not) for the catalogue page. Filtering, faceting and
// paging happen in queryProductCatalogue() on the returned rows.
async function listProductsForCatalogue() {
  return db.query(`select ${PRODUCT_COLUMNS} ${PRODUCT_FROM} order by p.created_at desc`);
}

// One product with its gallery, for the product page.
async function getProductBySlug(slug) {
  const rows = await db.query(
    `select ${PRODUCT_COLUMNS}, ${PRODUCT_IMAGES_COLUMN} ${PRODUCT_FROM} where p.slug = $1`,
    [slug]
  );
  return rows[0] || null;
}

async function getProductById(id) {
  const rows = await db.query(
    `select ${PRODUCT_COLUMNS}, ${PRODUCT_IMAGES_COLUMN} ${PRODUCT_FROM} where p.id = $1`,
    [id]
  );
  return rows[0] || null;
}

// Admin product list: every product including inactive ones, newest first, with
// an optional case-insensitive name/sku search.
async function listProductsForAdmin({ search } = {}) {
  const pattern = ilikePattern(search);
  if (pattern) {
    return db.query(
      `select ${PRODUCT_COLUMNS}, ${PRODUCT_IMAGES_COLUMN} ${PRODUCT_FROM}
        where p.name ilike $1 or p.sku ilike $1
        order by p.created_at desc`,
      [pattern]
    );
  }
  return db.query(
    `select ${PRODUCT_COLUMNS}, ${PRODUCT_IMAGES_COLUMN} ${PRODUCT_FROM} order by p.created_at desc`
  );
}

// Rating rows for a set of products; summarizeRatings() turns them into the
// average + count each product card shows.
async function productRatings(productIds) {
  const ids = Array.isArray(productIds) ? productIds.filter(Boolean) : [];
  if (ids.length === 0) return [];
  return db.query('select product_id, rating from public.reviews where product_id = any($1::uuid[])', [
    ids
  ]);
}

async function listSizeGuide(category) {
  if (typeof category === 'string' && category.trim()) {
    return db.query(
      'select * from public.size_guide where product_category = $1 order by created_at',
      [category.trim()]
    );
  }
  return db.query('select * from public.size_guide order by created_at');
}

async function listMaterialInfo(material) {
  if (typeof material === 'string' && material.trim()) {
    return db.query('select * from public.material_info where material_name = $1 order by created_at', [
      material.trim()
    ]);
  }
  return db.query('select * from public.material_info order by created_at');
}

async function getStoreSettings() {
  const rows = await db.query('select * from public.store_settings where id = 1');
  return rows[0] || null;
}

async function getLandingContent() {
  const rows = await db.query('select * from public.landing_page_content where id = 1');
  return rows[0] || null;
}

// ---------------------------------------------------------------------------
// Singletons (delivery settings, landing copy)
// ---------------------------------------------------------------------------

const LANDING_CONTENT_COLUMNS = new Set([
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
]);

// Upserts the id = 1 row with only the supplied, whitelisted columns. One
// statement, so it is atomic without an explicit transaction.
function upsertSingleton(table, allowedColumns, payload) {
  const entries = Object.entries(payload || {}).filter(([key]) => allowedColumns.has(key));
  if (entries.length === 0) return Promise.resolve(null);
  const columns = entries.map(([key]) => key);
  const params = entries.map(([, value]) => value);
  const insertColumns = ['id', ...columns, 'updated_at'].join(', ');
  const insertValues = ['1', ...params.map((_, index) => `$${index + 1}`), 'now()'].join(', ');
  const updates = [...columns.map((column) => `${column} = excluded.${column}`), 'updated_at = now()'].join(
    ', '
  );
  return db.query(
    `insert into public.${table} (${insertColumns})
     values (${insertValues})
     on conflict (id) do update set ${updates}
     returning *`,
    params
  );
}

async function saveStoreSettings(payload) {
  const rows = await upsertSingleton('store_settings', DELIVERY_SETTINGS_COLUMNS, payload);
  if (rows) return rows[0];
  return getStoreSettings();
}

async function saveLandingContent(payload) {
  const rows = await upsertSingleton('landing_page_content', LANDING_CONTENT_COLUMNS, payload);
  if (rows) return rows[0];
  return getLandingContent();
}

// ---------------------------------------------------------------------------
// Product writes (admin)
// ---------------------------------------------------------------------------
// The admin product form is one operation: the product row, its homepage
// placements and its gallery rows are written together, or not at all. The image
// files themselves are uploaded to Supabase Storage by the route first (Storage
// is not the database and cannot join a transaction); if the database write
// then fails, the route removes the uploaded objects again.

const PRODUCT_WRITE_COLUMNS = new Set([
  'name', 'slug', 'category_id', 'brand', 'sku', 'description',
  'short_description', 'material', 'thread_count', 'size', 'color',
  'pattern', 'price', 'currency', 'compare_at_price', 'stock_quantity',
  'low_stock_threshold', 'is_active', 'is_featured', 'show_on_homepage',
  'care_instructions', 'image_url', 'color_variants'
]);

// JSONB array columns must be sent as JSON text: node-postgres serialises a
// plain JS array as a Postgres array literal, which a jsonb column rejects.
function columnParam(key, value) {
  return key === 'color_variants' ? JSON.stringify(value) : value;
}

function productEntries(payload, primaryUrl) {
  const row = { ...payload };
  if (primaryUrl) row.image_url = primaryUrl;
  return Object.entries(row).filter(([key]) => PRODUCT_WRITE_COLUMNS.has(key));
}

async function insertProductSections(client, productId, sections) {
  for (const [index, section] of sections.entries()) {
    await client.query(
      'insert into public.product_sections (product_id, section, sort_order) values ($1, $2, $3)',
      [productId, section, index]
    );
  }
}

async function insertProductImages(client, productId, urls, startAt) {
  let next = startAt;
  for (const url of urls) {
    await client.query(
      'insert into public.product_images (product_id, url, is_primary, sort_order) values ($1, $2, false, $3)',
      [productId, url, next]
    );
    next += 1;
  }
}

async function createProduct({ payload = {}, sections, primaryUrl, galleryUrls = [] } = {}) {
  return db.withTransaction(async (client) => {
    const entries = productEntries(payload, primaryUrl);
    if (entries.length === 0) throw db.appError(400, 'No supported fields supplied');
    const columns = entries.map(([key]) => key);
    const params = entries.map(([key, value]) => columnParam(key, value));
    const placeholders = params.map((_, index) => `$${index + 1}`);

    const { rows } = await client.query(
      `insert into public.products (${columns.join(', ')})
       values (${placeholders.join(', ')})
       returning *`,
      params
    );
    const product = rows[0];

    if (Array.isArray(sections)) await insertProductSections(client, product.id, sections);
    if (primaryUrl) {
      await client.query(
        'insert into public.product_images (product_id, url, is_primary, sort_order) values ($1, $2, true, 0)',
        [product.id, primaryUrl]
      );
    }
    await insertProductImages(client, product.id, galleryUrls, primaryUrl ? 1 : 0);
    return product;
  });
}

async function updateProduct(productId, { payload = {}, sections, primaryUrl, galleryUrls = [] } = {}) {
  return db.withTransaction(async (client) => {
    const entries = productEntries(payload, primaryUrl);
    if (entries.length > 0) {
      const params = entries.map(([key, value]) => columnParam(key, value));
      const sets = entries.map(([key], index) => `${key} = $${index + 1}`);
      params.push(productId);
      await client.query(
        `update public.products set ${sets.join(', ')}, updated_at = now() where id = $${params.length}`,
        params
      );
    }

    if (Array.isArray(sections)) {
      await client.query('delete from public.product_sections where product_id = $1', [productId]);
      await insertProductSections(client, productId, sections);
    }

    // A new hero photo replaces the previous primary gallery row.
    if (primaryUrl) {
      await client.query(
        'delete from public.product_images where product_id = $1 and is_primary = true',
        [productId]
      );
      await client.query(
        'insert into public.product_images (product_id, url, is_primary, sort_order) values ($1, $2, true, 0)',
        [productId, primaryUrl]
      );
    }

    if (galleryUrls.length > 0) {
      const { rows } = await client.query(
        'select coalesce(max(sort_order), -1) as max_sort from public.product_images where product_id = $1',
        [productId]
      );
      await insertProductImages(client, productId, galleryUrls, Number(rows[0].max_sort) + 1);
    }
  });
}

// Deletes the product (images, cart rows and reviews cascade; order lines keep
// their row with product_id null) and returns the storage URLs the caller may
// clean up afterwards.
async function deleteProduct(productId) {
  return db.withTransaction(async (client) => {
    const { rows: images } = await client.query(
      'select url from public.product_images where product_id = $1',
      [productId]
    );
    const { rows } = await client.query('delete from public.products where id = $1 returning *', [
      productId
    ]);
    if (!rows[0]) return null;
    return { product: rows[0], imageUrls: images.map((image) => image.url) };
  });
}

async function deleteProductImage(productId, imageId) {
  const rows = await db.query(
    'delete from public.product_images where id = $1 and product_id = $2 returning *',
    [imageId, productId]
  );
  return rows[0] || null;
}

// The few product columns the admin update route needs before uploading files.
async function getProductBasics(productId) {
  const rows = await db.query('select id, slug, image_url from public.products where id = $1', [
    productId
  ]);
  return rows[0] || null;
}

async function listProductImages(productId) {
  return db.query('select id, url, sort_order from public.product_images where product_id = $1', [
    productId
  ]);
}

module.exports = {
  ilikePattern,
  listCategories,
  listProductsForCatalogue,
  listProductsForAdmin,
  getProductBySlug,
  getProductById,
  getProductBasics,
  listProductImages,
  productRatings,
  listSizeGuide,
  listMaterialInfo,
  getStoreSettings,
  getLandingContent,
  saveStoreSettings,
  saveLandingContent,
  createProduct,
  updateProduct,
  deleteProduct,
  deleteProductImage
};
