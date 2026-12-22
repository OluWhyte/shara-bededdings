const test = require('node:test');
const assert = require('node:assert/strict');

// server.js throws at import time when Supabase env is missing. The helpers under
// test never touch the network, so placeholders are enough.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-key';

const app = require('../server');
const {
  isUuid,
  isDatabaseUnavailable,
  ilikeValue,
  parseProfileAddress,
  parseProfilePayload,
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
  DEFAULT_DELIVERY_SETTINGS
} = app.helpers;

test('isUuid accepts only canonical UUIDs', () => {
  assert.equal(isUuid('3f1c2a4e-5b6d-4c7e-8f90-123456789abc'), true);
  assert.equal(isUuid('3F1C2A4E-5B6D-4C7E-8F90-123456789ABC'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid('3f1c2a4e-5b6d-4c7e-8f90-123456789abc0'), false);
  assert.equal(isUuid(undefined), false);
  assert.equal(isUuid(42), false);
});

test('isDatabaseUnavailable recognises transport failures and paused projects', () => {
  // supabase-js reports a failed fetch as status 0.
  assert.equal(isDatabaseUnavailable({ status: 0, message: 'TypeError: fetch failed' }), true);
  // Supabase Auth cannot reach Postgres either when the project is paused.
  assert.equal(
    isDatabaseUnavailable({ status: 500, message: 'Database error querying schema' }),
    true
  );
  // PostgREST connection pool codes, and the wording a paused project returns.
  assert.equal(isDatabaseUnavailable({ code: 'PGRST003', message: 'timeout' }), true);
  assert.equal(isDatabaseUnavailable({ message: 'The database is currently not reachable' }), true);
  // A gateway 5xx means the backend behind Supabase is down.
  assert.equal(isDatabaseUnavailable({ status: 503, message: 'Service Unavailable' }), true);

  // Ordinary caller mistakes and rule violations stay as they were.
  assert.equal(isDatabaseUnavailable({ status: 400, message: 'name is required' }), false);
  assert.equal(isDatabaseUnavailable({ status: 401, message: 'Invalid JWT' }), false);
  assert.equal(isDatabaseUnavailable({ code: 'P0001', message: 'Not enough stock' }), false);
  assert.equal(isDatabaseUnavailable({ code: '23505', message: 'duplicate key value' }), false);
  assert.equal(isDatabaseUnavailable(null), false);
  assert.equal(isDatabaseUnavailable(undefined), false);
});

test('ilikeValue neutralises PostgREST filter punctuation', () => {
  assert.equal(ilikeValue('sheets'), '"%sheets%"');
  assert.equal(ilikeValue('a,b'), '"%a b%"');
  assert.equal(ilikeValue('star(*)'), '"%star%"');
  assert.equal(ilikeValue('50%_off'), '"%50 off%"');
  assert.equal(ilikeValue('say "hi"'), '"%say hi%"');
  // ':' and ',' are stripped; '.' is harmless once the value is double-quoted.
  assert.equal(ilikeValue('name:eq.anything'), '"%name eq.anything%"');
  assert.equal(ilikeValue('   '), null);
  assert.equal(ilikeValue(null), null);
  assert.equal(ilikeValue(undefined), null);
  assert.equal(ilikeValue('x'.repeat(200)), `"%${'x'.repeat(100)}%"`);
});

const CATALOGUE = [
  {
    id: 'p1',
    name: 'Cotton Sateen Sheet Set',
    short_description: 'Silky sateen bedding.',
    price: 129.99,
    compare_at_price: 159.99,
    stock_quantity: 10,
    material: 'Egyptian cotton',
    size: 'Queen',
    color: 'Ivory',
    color_variants: [{ name: 'White', hex: '#ffffff', image_url: null }],
    pattern: 'Sateen',
    brand: 'Shara',
    slug: 'cotton-sateen-sheet-set',
    show_on_homepage: true,
    homepage_sections: ['best_of_sale'],
    category_id: 'cat-1',
    categories: { name: 'Sheet Sets', slug: 'sheet-sets' },
    created_at: '2026-01-04T00:00:00Z'
  },
  {
    id: 'p2',
    name: 'Linen Sheet Set',
    price: 42000,
    compare_at_price: null,
    stock_quantity: 0,
    material: '100% Linen',
    size: 'Double',
    color: 'Sand',
    color_variants: [],
    pattern: 'Plain',
    brand: 'Shara',
    slug: 'linen-sheet-set',
    show_on_homepage: false,
    homepage_sections: [],
    category_id: 'cat-1',
    categories: { name: 'Sheet Sets', slug: 'sheet-sets' },
    created_at: '2026-01-05T00:00:00Z'
  },
  {
    id: 'p3',
    name: 'Memory Foam Pillow',
    price: 18500,
    compare_at_price: null,
    stock_quantity: 4,
    material: 'Memory Foam',
    size: 'Standard',
    color: 'White',
    pattern: 'Plain',
    brand: 'Shara',
    slug: 'memory-foam-pillow',
    show_on_homepage: true,
    homepage_sections: ['new_trending'],
    category_id: 'cat-2',
    categories: { name: 'Pillows', slug: 'pillows' },
    created_at: '2026-01-01T00:00:00Z'
  },
  {
    id: 'p4',
    name: 'Scented Reed Diffuser Set',
    price: 9500,
    compare_at_price: 11000,
    stock_quantity: 8,
    material: 'Fragrance oil',
    size: '200ml',
    color: 'Clear',
    pattern: 'Plain',
    brand: 'Shara',
    slug: 'scented-reed-diffuser-set',
    show_on_homepage: true,
    homepage_sections: ['shop_the_look'],
    category_id: 'cat-3',
    categories: { name: 'Interior Decor', slug: 'interior-decor' },
    created_at: '2026-01-03T00:00:00Z'
  },
  {
    id: 'p5',
    name: 'Waffle Hand Towel Set',
    price: 12500,
    compare_at_price: 14000,
    stock_quantity: 3,
    material: 'Zero-twist cotton',
    size: 'Hand Towel',
    color: 'Stone',
    pattern: 'Ribbed',
    brand: 'Shara',
    slug: 'waffle-hand-towel-set',
    show_on_homepage: true,
    homepage_sections: ['new_trending', 'shop_the_look'],
    category_id: 'cat-4',
    categories: { name: 'Towels', slug: 'towels' },
    created_at: '2026-01-02T00:00:00Z'
  }
];

test('parseCatalogQuery normalises lists, flags, sorting and pagination bounds', () => {
  assert.deepEqual(
    parseCatalogQuery({
      material: ['Cotton', 'cotton, Linen'],
      currency: 'usd',
      min_price: '100',
      max_price: '-5',
      in_stock: '1',
      on_sale: 'false',
      sort: 'price-asc',
      page: '2',
      limit: '999',
      section: 'best_of_sale,not-a-section'
    }),
    {
      categories: [],
      sections: ['best_of_sale'],
      search: '',
      currency: 'USD',
      minPrice: 100,
      maxPrice: null,
      materials: ['Cotton', 'Linen'],
      sizes: [],
      colors: [],
      patterns: [],
      brands: [],
      inStock: true,
      onSale: false,
      showOnHomepage: null,
      featured: null,
      sort: 'price-asc',
      page: 2,
      limit: 100
    }
  );
  assert.equal(parseCatalogQuery({ sort: 'unknown' }).sort, 'newest');
  assert.equal(parseCatalogQuery({ page: '0', limit: 'abc' }).page, 1);
  assert.equal(parseCatalogQuery({ limit: 'abc' }).limit, 12);
  assert.equal(parseCatalogQuery({ currency: 'eur' }).currency, '');
});

test('queryProductCatalogue filters by category, search, attributes and facets', () => {
  const byCategory = queryProductCatalogue(CATALOGUE, { category: 'sheet-sets' });
  assert.equal(byCategory.total, 2);
  assert.deepEqual(byCategory.items.map((item) => item.id), ['p2', 'p1']);
  assert.deepEqual(
    byCategory.facets.materials,
    [
      { value: '100% Linen', count: 1 },
      { value: 'Egyptian cotton', count: 1 }
    ]
  );
  assert.equal(byCategory.facets.price_min, 129.99);
  assert.equal(byCategory.facets.price_max, 42000);
  assert.equal(byCategory.facets.on_sale_count, 1);
  assert.equal(byCategory.facets.in_stock_count, 1);

  // Accepts a category uuid too.
  assert.equal(queryProductCatalogue(CATALOGUE, { category: 'cat-1' }).total, 2);

  // All search tokens must match, across name, material, size and category.
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { search: 'cotton queen' }).items.map((item) => item.id),
    ['p1']
  );

  // Attribute matching is case-insensitive and ORs values within a group.
  assert.equal(
    queryProductCatalogue(CATALOGUE, { material: ['egyptian cotton', '100% LINEN'] }).total,
    2
  );

  // Colour variants count as colours, but a product only appears once.
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { color: 'white' }).items.map((item) => item.id),
    ['p1', 'p3']
  );

  // Facets are computed before the shopper's attribute narrowing.
  const narrowed = queryProductCatalogue(CATALOGUE, { category: 'sheet-sets', material: '100% Linen' });
  assert.equal(narrowed.total, 1);
  assert.equal(narrowed.items[0].id, 'p2');
  assert.equal(narrowed.facets.materials.length, 2);
});

test('queryProductCatalogue handles price, stock, sale, section and sort filters', () => {
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { on_sale: 'true' }).items.map((item) => item.id),
    ['p1', 'p4', 'p5']
  );
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { on_sale: 'true', min_price: '10000' }).items.map((item) => item.id),
    ['p5']
  );
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { in_stock: 'false' }).items.map((item) => item.id),
    ['p2']
  );
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { section: 'new_trending' }).items.map((item) => item.id),
    ['p5', 'p3']
  );
  assert.equal(queryProductCatalogue(CATALOGUE, { show_on_homepage: 'true' }).total, 4);
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { sort: 'price-asc' }).items.map((item) => item.id),
    ['p1', 'p4', 'p5', 'p3', 'p2']
  );
  assert.deepEqual(
    queryProductCatalogue(CATALOGUE, { sort: 'name' }).items.map((item) => item.id),
    ['p1', 'p2', 'p3', 'p4', 'p5']
  );
});

test('queryProductCatalogue paginates after filtering and sorting', () => {
  const first = queryProductCatalogue(CATALOGUE, { sort: 'price-asc', limit: '2', page: '1' });
  assert.equal(first.total, 5);
  assert.equal(first.page_size, 2);
  assert.equal(first.total_pages, 3);
  assert.deepEqual(first.items.map((item) => item.id), ['p1', 'p4']);
  assert.equal(first.facets.price_min, 129.99);

  const second = queryProductCatalogue(CATALOGUE, { sort: 'price-asc', limit: '2', page: '2' });
  assert.deepEqual(second.items.map((item) => item.id), ['p5', 'p3']);

  const third = queryProductCatalogue(CATALOGUE, { sort: 'price-asc', limit: '2', page: '3' });
  assert.deepEqual(third.items.map((item) => item.id), ['p2']);

  const empty = queryProductCatalogue(CATALOGUE, { search: 'does-not-exist' });
  assert.equal(empty.total, 0);
  assert.equal(empty.total_pages, 0);
  assert.deepEqual(empty.items, []);
});

test('parseProductPayload keeps only supplied keys and coerces types', () => {
  // Partial update: price only, nothing else is nulled out.
  assert.deepEqual(parseProductPayload({ price: '129.99' }), { payload: { price: 129.99 } });
  assert.deepEqual(parseProductPayload({ price: '8900.00' }), { payload: { price: 8900 } });

  assert.deepEqual(parseProductPayload({ is_active: 'false', is_featured: '1' }).payload, {
    is_active: false,
    is_featured: true
  });
  assert.deepEqual(parseProductPayload({ is_active: true }).payload, { is_active: true });

  // Integer columns are truncated, not rejected.
  assert.deepEqual(parseProductPayload({ stock_quantity: '12.9' }).payload, {
    stock_quantity: 12
  });

  // Empty numeric input clears the column instead of writing NaN.
  assert.deepEqual(parseProductPayload({ compare_at_price: '' }).payload, {
    compare_at_price: null
  });

  // Empty text clears the column.
  assert.deepEqual(parseProductPayload({ sku: '' }).payload, { sku: null });

  // Material is optional and free-text: admins can use any value or clear it.
  assert.deepEqual(parseProductPayload({ material: '' }).payload, { material: null });
  assert.deepEqual(parseProductPayload({ material: 'Bamboo blend' }).payload, {
    material: 'Bamboo blend'
  });

  // Product currency is stored in the database and limited to supported codes.
  assert.deepEqual(parseProductPayload({ currency: 'usd' }).payload, { currency: 'USD' });
  assert.deepEqual(parseProductPayload({ currency: 'NGN' }).payload, { currency: 'NGN' });
  assert.equal(
    parseProductPayload({ currency: '' }).error,
    'currency must be one of: NGN, USD'
  );
  assert.equal(
    parseProductPayload({ currency: 'EUR' }).error,
    'currency must be one of: NGN, USD'
  );

  // Unknown keys never reach the database payload.
  assert.deepEqual(parseProductPayload({ hacker: 'yes' }).payload, {});

  assert.equal(parseProductPayload({ price: 'abc' }).error, 'price must be a number');
  assert.equal(parseProductPayload({ price: -1 }).error, 'price cannot be negative');
  assert.equal(parseProductPayload({ stock_quantity: '-3' }).error, 'stock_quantity cannot be negative');

  // Homepage visibility is a boolean column separate from is_active.
  assert.deepEqual(parseProductPayload({ show_on_homepage: 'false' }).payload, {
    show_on_homepage: false
  });
  assert.deepEqual(parseProductPayload({ show_on_homepage: 'true' }).payload, {
    show_on_homepage: true
  });
});

test('queryProductCatalogue keeps price filters and sorting within one currency', () => {
  const mixed = [
    {
      ...CATALOGUE[0],
      id: 'usd-1',
      slug: 'usd-sheet-set',
      price: 120,
      compare_at_price: null,
      currency: 'USD'
    },
    { ...CATALOGUE[1], id: 'ngn-1', slug: 'ngn-sheet-set', price: 42000, currency: 'NGN' },
    { ...CATALOGUE[2], id: 'ngn-2', slug: 'ngn-pillow', price: 18500, currency: 'NGN' }
  ];

  const all = queryProductCatalogue(mixed, {});
  assert.deepEqual(all.facets.currencies, [
    { value: 'NGN', count: 2 },
    { value: 'USD', count: 1 }
  ]);
  // Raw amounts from two currencies are not comparable, so no price range yet.
  assert.equal(all.facets.price_currency, null);
  assert.equal(all.facets.price_min, null);
  assert.equal(all.facets.price_max, null);
  assert.equal(queryProductCatalogue(mixed, { min_price: '100000' }).total, 3);

  const usd = queryProductCatalogue(mixed, { currency: 'USD' });
  assert.deepEqual(usd.items.map((item) => item.id), ['usd-1']);
  assert.equal(usd.facets.price_currency, 'USD');
  assert.equal(usd.facets.price_min, 120);
  assert.equal(usd.facets.price_max, 120);
  // The selector still shows every currency after one is chosen.
  assert.deepEqual(usd.facets.currencies, all.facets.currencies);

  const ngn = queryProductCatalogue(mixed, { currency: 'NGN', min_price: '20000' });
  assert.deepEqual(ngn.items.map((item) => item.id), ['ngn-1']);

  const sorted = queryProductCatalogue(mixed, { sort: 'price-asc' });
  assert.deepEqual(sorted.items.map((item) => item.id), ['ngn-2', 'ngn-1', 'usd-1']);
});

test('parseHomepageSections validates curated homepage placement names', () => {
  assert.deepEqual(
    parseHomepageSections(JSON.stringify(['shop_the_look', 'best_of_sale', 'shop_the_look'])),
    { sections: ['shop_the_look', 'best_of_sale'] }
  );
  assert.deepEqual(parseHomepageSections(JSON.stringify([])), { sections: [] });
  assert.deepEqual(parseHomepageSections(''), { sections: [] });
  assert.match(parseHomepageSections('{').error, /valid JSON/);
  assert.match(parseHomepageSections('{}').error, /must be an array/);
  assert.match(parseHomepageSections(['not-a-section']).error, /best_of_sale/);
});

test('withProductSections flattens embedded placement rows into homepage_sections', () => {
  assert.deepEqual(
    withProductSections([
      {
        id: 'p1',
        product_sections: [{ section: 'best_of_sale' }, { section: 'shop_the_look' }]
      }
    ]),
    [{ id: 'p1', homepage_sections: ['best_of_sale', 'shop_the_look'] }]
  );
  assert.deepEqual(withProductSections([{ id: 'p2' }]), [{ id: 'p2', homepage_sections: [] }]);
});

test('parseProductPayload normalises and validates color_variants', () => {
  const parsed = parseProductPayload({
    color_variants: JSON.stringify([
      { name: ' White ', hex: '#FFFFFF', image_ref: 'hero' },
      { name: 'Black', image_url: 'https://cdn.example/black.jpg' },
      { name: 'Sage', image_ref: 'new-gallery:0' }
    ])
  });
  assert.equal(parsed.error, undefined);
  assert.deepEqual(parsed.payload.color_variants, [
    { name: 'White', hex: '#ffffff', image_ref: 'hero', image_url: null },
    {
      name: 'Black',
      hex: null,
      image_ref: null,
      image_url: 'https://cdn.example/black.jpg'
    },
    { name: 'Sage', hex: null, image_ref: 'new-gallery:0', image_url: null }
  ]);

  // Empty clears the list; plain JSON arrays work for JSON API callers too.
  assert.deepEqual(parseProductPayload({ color_variants: '[]' }).payload.color_variants, []);
  assert.deepEqual(parseProductPayload({ color_variants: [{ name: 'Ivory' }] }).payload.color_variants, [
    { name: 'Ivory', hex: null, image_ref: null, image_url: null }
  ]);

  assert.match(parseProductPayload({ color_variants: '{' }).error, /valid JSON/);
  assert.match(parseProductPayload({ color_variants: '{}' }).error, /must be an array/);
  assert.match(parseProductPayload({ color_variants: [{ name: ' ' }] }).error, /needs a name/);
  assert.match(
    parseProductPayload({ color_variants: [{ name: 'Black' }, { name: ' black ' }] }).error,
    /Duplicate colour name/
  );
  assert.match(
    parseProductPayload({ color_variants: [{ name: 'Black', hex: 'black' }] }).error,
    /hex code/
  );
  assert.match(
    parseProductPayload({ color_variants: [{ name: 'Black', image_url: 'javascript:alert(1)' }] })
      .error,
    /image_url/
  );
  assert.match(
    parseProductPayload({ color_variants: [{ name: 'Black', image_ref: 'gallery:nope' }] }).error,
    /invalid image reference/
  );
  assert.match(
    parseProductPayload({
      color_variants: Array.from({ length: 9 }, (_, i) => ({ name: `Colour ${i}` }))
    }).error,
    /8 items or fewer/
  );
});

test('color variant image refs validate before upload and resolve to final URLs', () => {
  const galleryId = '3f1c2a4e-5b6d-4c7e-8f90-123456789abc';
  const variants = [
    { name: 'White', hex: '#ffffff', image_ref: 'hero', image_url: null },
    { name: 'Black', hex: null, image_ref: 'new-gallery:1', image_url: null },
    { name: 'Sage', hex: null, image_ref: `gallery:${galleryId}`, image_url: null }
  ];

  assert.equal(
    validateColorVariantRefs(variants, {
      hasHero: true,
      galleryIds: new Set([galleryId]),
      galleryCount: 2
    }),
    null
  );
  assert.match(
    validateColorVariantRefs(variants, {
      hasHero: false,
      galleryIds: new Set([galleryId]),
      galleryCount: 2
    }),
    /main photo/
  );
  assert.match(
    validateColorVariantRefs(variants, { hasHero: true, galleryIds: new Set(), galleryCount: 2 }),
    /gallery photo/
  );
  assert.match(
    validateColorVariantRefs(variants, {
      hasHero: true,
      galleryIds: new Set([galleryId]),
      galleryCount: 1
    }),
    /not uploaded/
  );

  const resolved = resolveColorVariantImages(variants, {
    heroUrl: 'https://cdn.example/white.jpg',
    galleryById: new Map([[galleryId, 'https://cdn.example/sage.jpg']]),
    uploadedGalleryUrls: ['https://cdn.example/detail.jpg', 'https://cdn.example/black.jpg']
  });
  assert.deepEqual(resolved.variants, [
    { name: 'White', hex: '#ffffff', image_url: 'https://cdn.example/white.jpg' },
    { name: 'Black', hex: null, image_url: 'https://cdn.example/black.jpg' },
    { name: 'Sage', hex: null, image_url: 'https://cdn.example/sage.jpg' }
  ]);
});

test('summarizeRatings returns the average score and reviewer count per product', () => {
  assert.deepEqual(
    summarizeRatings([
      { product_id: 'p1', rating: 5 },
      { product_id: 'p1', rating: 4 },
      { product_id: 'p1', rating: 4 },
      { product_id: 'p2', rating: 1 }
    ]),
    {
      p1: { average_rating: 4.3, review_count: 3 },
      p2: { average_rating: 1, review_count: 1 }
    }
  );
  assert.deepEqual(summarizeRatings([]), {});
  assert.deepEqual(summarizeRatings(null), {});
});

test('summarizeReviewEligibility only allows reviews after a delivered order', () => {
  // Nothing bought yet: no form and no "on the way" note.
  assert.deepEqual(summarizeReviewEligibility([]), { can_review: false, has_open_order: false });
  assert.deepEqual(summarizeReviewEligibility(null), {
    can_review: false,
    has_open_order: false
  });
  // Paid and still moving: the product page explains the wait instead of a form.
  assert.deepEqual(summarizeReviewEligibility([{ status: 'processing' }]), {
    can_review: false,
    has_open_order: true
  });
  assert.deepEqual(summarizeReviewEligibility([{ status: 'shipped' }]), {
    can_review: false,
    has_open_order: true
  });
  // Delivered once is enough, even alongside an order that is still open.
  assert.deepEqual(
    summarizeReviewEligibility([{ status: 'shipped' }, { status: 'delivered' }]),
    { can_review: true, has_open_order: false }
  );
});

test('parseLandingContentPayload trims text, preserves line breaks and validates fields', () => {
  assert.deepEqual(
    parseLandingContentPayload({
      hero_title: '  Sleep better,\r\nlive beautifully.  ',
      hero_media_type: 'image',
      hero_primary_cta_href: '/#products',
      featured_heading: ''
    }),
    {
      payload: {
        hero_title: 'Sleep better,\nlive beautifully.',
        hero_media_type: 'image',
        hero_primary_cta_href: '/#products',
        featured_heading: ''
      }
    }
  );

  // Unknown keys and dangerous URL schemes never reach the database payload.
  assert.deepEqual(parseLandingContentPayload({ hacker: 'yes' }).payload, {});
  assert.match(
    parseLandingContentPayload({ hero_primary_cta_href: 'javascript:alert(1)' }).error,
    /root-relative/
  );
  assert.match(
    parseLandingContentPayload({ banner_image_url: 'javascript:alert(1)' }).error,
    /http\(s\) URL/
  );
  assert.match(
    parseLandingContentPayload({ hero_media_type: 'gif' }).error,
    /hero_media_type must be image or video/
  );
  assert.match(
    parseLandingContentPayload({ hero_title: 'x'.repeat(161) }).error,
    /160 characters or fewer/
  );
});

test('withLandingDefaults fills missing values but keeps intentional blanks', () => {
  const merged = withLandingDefaults({ hero_title: 'Custom title', hero_eyebrow: '' });
  assert.equal(merged.hero_title, 'Custom title');
  assert.equal(merged.hero_eyebrow, '');
  assert.equal(merged.featured_heading, DEFAULT_LANDING_CONTENT.featured_heading);
  assert.equal(merged.hero_image_url, DEFAULT_LANDING_CONTENT.hero_image_url);
  assert.equal(withLandingDefaults(null).video_url, DEFAULT_LANDING_CONTENT.video_url);
});

test('parseDeliverySettingsPayload validates partial fee and threshold updates', () => {
  assert.deepEqual(
    parseDeliverySettingsPayload({
      ngn_delivery_fee: '2500',
      ngn_free_delivery_threshold: '50000.256',
      usd_delivery_fee: 0
    }),
    {
      payload: {
        ngn_delivery_fee: 2500,
        ngn_free_delivery_threshold: 50000.26,
        usd_delivery_fee: 0
      }
    }
  );

  // Blank/null thresholds clear free delivery; blank fees are rejected.
  assert.deepEqual(parseDeliverySettingsPayload({ ngn_free_delivery_threshold: '' }).payload, {
    ngn_free_delivery_threshold: null
  });
  assert.deepEqual(parseDeliverySettingsPayload({ usd_free_delivery_threshold: null }).payload, {
    usd_free_delivery_threshold: null
  });
  assert.equal(
    parseDeliverySettingsPayload({ ngn_delivery_fee: '' }).error,
    'ngn_delivery_fee is required'
  );

  assert.match(parseDeliverySettingsPayload({ usd_delivery_fee: -1 }).error, /zero or more/);
  assert.match(parseDeliverySettingsPayload({ ngn_free_delivery_threshold: 0 }).error, /greater than zero/);
  assert.match(parseDeliverySettingsPayload({ usd_delivery_fee: 'abc' }).error, /zero or more/);
  assert.match(parseDeliverySettingsPayload({ usd_delivery_fee: true }).error, /must be a number/);
  assert.match(parseDeliverySettingsPayload({ usd_delivery_fee: 1e9 }).error, /too large/);
  assert.deepEqual(parseDeliverySettingsPayload({ hacker: 'yes' }).payload, {});
});

test('withDeliverySettings fills missing fields from defaults', () => {
  assert.deepEqual(withDeliverySettings(null), DEFAULT_DELIVERY_SETTINGS);
  assert.deepEqual(
    withDeliverySettings({
      ngn_delivery_fee: '2500.00',
      ngn_free_delivery_threshold: null,
      usd_delivery_fee: 12.5,
      usd_free_delivery_threshold: '200.00'
    }),
    {
      ngn_delivery_fee: 2500,
      ngn_free_delivery_threshold: null,
      usd_delivery_fee: 12.5,
      usd_free_delivery_threshold: 200
    }
  );
  // A row with null thresholds keeps free delivery disabled rather than the default.
  assert.equal(withDeliverySettings({ usd_free_delivery_threshold: null }).usd_free_delivery_threshold, null);
});

test('storagePathFromPublicUrl extracts the object path only for our bucket', () => {
  assert.equal(
    storagePathFromPublicUrl(
      'https://example.supabase.co/storage/v1/object/public/product-images/sheet/1-photo.jpg'
    ),
    'sheet/1-photo.jpg'
  );
  assert.equal(
    storagePathFromPublicUrl(
      'https://example.supabase.co/storage/v1/object/public/product-images/a%20b.png?t=123'
    ),
    'a b.png'
  );
  assert.equal(storagePathFromPublicUrl('https://example.com/other-bucket/photo.jpg'), null);
  assert.equal(storagePathFromPublicUrl(null), null);
});

test('parseProfileAddress trims, validates and normalises saved delivery addresses', () => {
  assert.deepEqual(
    parseProfileAddress({
      line1: '  12 Adeola Street ',
      line2: '  ',
      city: ' Lagos ',
      region: 'Lagos',
      postal_code: ' 100001 ',
      country: ' Nigeria ',
      hacker: 'ignored'
    }),
    {
      value: {
        line1: '12 Adeola Street',
        line2: null,
        city: 'Lagos',
        region: 'Lagos',
        postal_code: '100001',
        country: 'Nigeria'
      }
    }
  );

  assert.deepEqual(parseProfileAddress(null), { value: null });
  assert.equal(parseProfileAddress('street').error, 'Address must be an object');
  assert.equal(parseProfileAddress([]).error, 'Address must be an object');
  assert.equal(parseProfileAddress({ line1: '12 Adeola Street', city: 'Lagos' }).error, 'Country is required');
  assert.equal(parseProfileAddress({ line1: '12 Adeola Street', country: 'Nigeria' }).error, 'City is required');
  assert.equal(parseProfileAddress({ line1: ' ', city: 'Lagos', country: 'Nigeria' }).error, 'Address line 1 is required');
  assert.match(parseProfileAddress({ line1: 12, city: 'Lagos', country: 'Nigeria' }).error, /must be text/);
  assert.match(
    parseProfileAddress({ line1: 'x'.repeat(201), city: 'Lagos', country: 'Nigeria' }).error,
    /200 characters or fewer/
  );
});

test('parseProfilePayload accepts only supported profile fields', () => {
  // Shared by PUT /api/me and PUT /api/admin/users/:id. Unknown keys (role,
  // email, id, ...) are dropped before the update reaches profiles.
  assert.deepEqual(
    parseProfilePayload({
      first_name: ' Ada ',
      last_name: ' Obi ',
      phone: ' 0801 ',
      address: null,
      role: 'admin',
      email: 'someone@example.com'
    }),
    {
      updates: {
        first_name: 'Ada',
        last_name: 'Obi',
        phone: '0801',
        address: null
      }
    }
  );

  // Older clients still send a single full_name.
  assert.deepEqual(parseProfilePayload({ full_name: 'Ada Chidinma Obi' }), {
    updates: { first_name: 'Ada', last_name: 'Chidinma Obi' }
  });

  assert.equal(parseProfilePayload({}).error, 'No supported fields supplied');
  assert.equal(parseProfilePayload(null).error, 'No supported fields supplied');
  assert.equal(parseProfilePayload({ address: 'street' }).error, 'Address must be an object');
  assert.equal(
    parseProfilePayload({ address: { line1: '12 Adeola Street', city: 'Lagos' } }).error,
    'Country is required'
  );
});
