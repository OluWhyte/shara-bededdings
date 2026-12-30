const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

// server.js throws at import time when Supabase env is missing. The helpers under
// test never touch the network, so placeholders are enough.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-key';

const app = require('../server');
const {
  isUuid,
  isDatabaseUnavailable,
  cronRequestAuthorized,
  ilikePattern,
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
  DEFAULT_DELIVERY_SETTINGS,
  paystackConfigured,
  paystackSecretKey,
  supportedCurrencies,
  paymentChannels,
  storefrontUrl,
  paymentCallbackUrl,
  toMinorUnits,
  newPaymentReference,
  paymentReferenceIsValid,
  signatureIsValid,
  readVerifyResponse,
  parseWebhookEvent,
  evaluatePayment,
  mismatchNote,
  orderPaymentWindowMinutes,
  initializeTransaction,
  verifyTransaction,
  databaseSsl,
  normalizeDatabaseUrl,
  databaseConfigured,
  deliveryFee,
  orderTotals,
  roundMoney,
  normalizeOrderCurrency,
  currencyLabel,
  profileNamesFromUser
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

test('ilikePattern escapes SQL LIKE wildcards so a search term stays literal', () => {
  assert.equal(ilikePattern('sheets'), '%sheets%');
  // `%`, `_` and `\` are made literal with the default LIKE escape character.
  assert.equal(ilikePattern('50%_off'), '%50\\%\\_off%');
  assert.equal(ilikePattern('back\\slash'), '%back\\\\slash%');
  // Commas, quotes and parentheses are ordinary characters in a bound LIKE
  // parameter (no PostgREST filter syntax to break any more).
  assert.equal(ilikePattern('a,b'), '%a,b%');
  assert.equal(ilikePattern('star(*)'), '%star(*)%');
  assert.equal(ilikePattern('   '), null);
  assert.equal(ilikePattern(null), null);
  assert.equal(ilikePattern(undefined), null);
  assert.equal(ilikePattern('  padded  '), '%padded%');
  assert.equal(ilikePattern('x'.repeat(200)), `%${'x'.repeat(100)}%`);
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
    categories: { name: 'Bedsheets', slug: 'bedsheets' },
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
    categories: { name: 'Bedsheets', slug: 'bedsheets' },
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
    categories: { name: 'Combos & Bundles', slug: 'combos-bundles' },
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
  const byCategory = queryProductCatalogue(CATALOGUE, { category: 'bedsheets' });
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
  const narrowed = queryProductCatalogue(CATALOGUE, { category: 'bedsheets', material: '100% Linen' });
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

// ---------------------------------------------------------------------------
// Online payment (Paystack hosted checkout) - payments.js
// ---------------------------------------------------------------------------

const ORDER_ID = '3f1c2a4e-5b6d-4c7e-8f90-123456789abc';
const REFERENCE = 'SB-3f1c2a4e-abcdefabcdefabcdefabcdef';

test('toMinorUnits converts an order total to the gateway subunit', () => {
  assert.equal(toMinorUnits(12500), 1250000);
  assert.equal(toMinorUnits(12500.5), 1250050);
  // decimal(10, 2) totals arrive as strings over JSON, and binary noise such as
  // 0.29 * 100 = 28.999999999999996 must not become 28 kobo.
  assert.equal(toMinorUnits('19.99'), 1999);
  assert.equal(toMinorUnits('0.29'), 29);

  // Anything that is not a positive amount is refused, never rounded to zero.
  assert.equal(toMinorUnits(0), null);
  assert.equal(toMinorUnits(-5), null);
  assert.equal(toMinorUnits('abc'), null);
  assert.equal(toMinorUnits(''), null);
  assert.equal(toMinorUnits(null), null);
  assert.equal(toMinorUnits(undefined), null);
});

test('newPaymentReference embeds the order id and 96 random bits', () => {
  const reference = newPaymentReference(ORDER_ID);
  assert.match(reference, /^SB-3f1c2a4e-[0-9a-f]{24}$/);
  assert.equal(paymentReferenceIsValid(reference), true);
  assert.notEqual(newPaymentReference(ORDER_ID), newPaymentReference(ORDER_ID));

  assert.equal(paymentReferenceIsValid('SB-3f1c2a4e-zzzz'), false);
  assert.equal(paymentReferenceIsValid('PAY-123'), false);
  assert.equal(paymentReferenceIsValid(''), false);
  assert.equal(paymentReferenceIsValid(undefined), false);
  assert.equal(paymentReferenceIsValid(`${REFERENCE}0`), false);
});

test('signatureIsValid checks the HMAC-SHA512 of the exact posted bytes', () => {
  const secret = 'sk_test_example';
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: REFERENCE } }));
  const digest = crypto.createHmac('sha512', secret).update(body).digest('hex');

  assert.equal(signatureIsValid(body, digest, secret), true);
  assert.equal(signatureIsValid(body, digest.toUpperCase(), secret), true);

  // One extra byte, the wrong key or a missing header all fail closed.
  assert.equal(signatureIsValid(Buffer.concat([body, Buffer.from(' ')]), digest, secret), false);
  assert.equal(signatureIsValid(body, digest, 'sk_test_other'), false);
  assert.equal(signatureIsValid(body, '', secret), false);
  assert.equal(signatureIsValid(body, digest, ''), false);
  assert.equal(signatureIsValid(Buffer.alloc(0), digest, secret), false);
  assert.equal(signatureIsValid(body, 'not-hex', secret), false);
});

test('evaluatePayment only settles a success whose amount and currency match', () => {
  const order = { total: '12500.00', currency: 'NGN' };
  const verified = {
    reference: REFERENCE,
    status: 'success',
    amountCents: 1250000,
    currency: 'NGN',
    channel: 'card',
    gatewayResponse: 'Approved',
    paidAt: '2026-01-01T00:00:00.000Z'
  };

  assert.equal(evaluatePayment(verified, order).outcome, 'paid');
  // A different amount or currency never settles, however successful it was.
  assert.equal(evaluatePayment({ ...verified, amountCents: 1250001 }, order).outcome, 'mismatch');
  assert.equal(evaluatePayment({ ...verified, amountCents: null }, order).outcome, 'mismatch');
  assert.equal(evaluatePayment({ ...verified, currency: 'USD' }, order).outcome, 'mismatch');

  // Final failures close the attempt; anything in flight stays pending.
  assert.equal(evaluatePayment({ ...verified, status: 'failed' }, order).outcome, 'failed');
  assert.equal(evaluatePayment({ ...verified, status: 'abandoned' }, order).outcome, 'failed');
  assert.equal(evaluatePayment({ ...verified, status: 'ongoing' }, order).outcome, 'pending');
  // The gateway said nothing at all.
  assert.equal(evaluatePayment(null, order).outcome, 'pending');
  // Webhook path: no order row in hand, so the database re-checks the amount.
  assert.equal(evaluatePayment(verified, null).outcome, 'paid');
  assert.equal(evaluatePayment({ ...verified, status: 'failed' }, null).outcome, 'failed');
});

test('readVerifyResponse and parseWebhookEvent normalise gateway payloads', () => {
  const data = {
    reference: REFERENCE,
    status: 'SUCCESS',
    amount: 1250000,
    currency: 'ngn',
    channel: 'card',
    gateway_response: 'Approved',
    paid_at: '2026-01-01T00:00:00.000Z'
  };

  const verified = readVerifyResponse({ status: true, message: 'Verification successful', data });
  assert.equal(verified.reference, REFERENCE);
  assert.equal(verified.status, 'success');
  assert.equal(verified.amountCents, 1250000);
  assert.equal(verified.currency, 'NGN');
  assert.equal(verified.channel, 'card');

  // A response that is not a gateway success is 'unknown', never paid.
  assert.equal(readVerifyResponse({ status: false, data }), null);
  assert.equal(readVerifyResponse(null), null);
  // An amount that is not an integer is not a figure we will settle.
  assert.equal(readVerifyResponse({ status: true, data: { ...data, amount: '1250000' } }).amountCents, null);

  const event = parseWebhookEvent({ event: 'charge.success', data });
  assert.equal(event.event, 'charge.success');
  assert.equal(event.reference, REFERENCE);
  assert.equal(event.amountCents, 1250000);
  assert.equal(parseWebhookEvent({ event: 'charge.success' }), null);
  assert.equal(parseWebhookEvent(null), null);
});

test('payment settings default to NGN-only card/transfer/ussd on the local storefront', () => {
  // No secret key means /api/orders/:id/pay answers 503 and nothing can be paid.
  assert.equal(paystackConfigured({}), false);
  assert.equal(paystackConfigured({ PAYSTACK_SECRET_KEY: '   ' }), false);
  assert.equal(paystackSecretKey({ PAYSTACK_SECRET_KEY: '  sk_test_x  ' }), 'sk_test_x');
  assert.equal(paystackConfigured({ PAYSTACK_SECRET_KEY: 'sk_test_x' }), true);

  // Only currencies the schema allows (NGN/USD) survive, and NGN is never lost.
  assert.deepEqual(supportedCurrencies({}), ['NGN']);
  assert.deepEqual(supportedCurrencies({ PAYSTACK_CURRENCIES: 'ngn, USD, EUR' }), ['NGN', 'USD']);
  assert.deepEqual(supportedCurrencies({ PAYSTACK_CURRENCIES: 'USD,NGN,NGN' }), ['USD', 'NGN']);
  assert.deepEqual(supportedCurrencies({ PAYSTACK_CURRENCIES: 'EUR' }), ['NGN']);

  assert.deepEqual(paymentChannels({}), ['card', 'bank_transfer', 'ussd']);
  assert.deepEqual(paymentChannels({ PAYSTACK_CHANNELS: 'Card, Bank_Transfer' }), ['card', 'bank_transfer']);
  assert.deepEqual(paymentChannels({ PAYSTACK_CHANNELS: ' , ' }), ['card', 'bank_transfer', 'ussd']);

  assert.equal(storefrontUrl({}), 'http://localhost:3000');
  assert.equal(storefrontUrl({ NEXT_PUBLIC_APP_URL: 'https://shara.example/' }), 'https://shara.example');
  // Bare /orders: Paystack appends ?trxref=…&reference=… when it redirects back,
  // so the callback URL must not carry a reference of its own.
  assert.equal(paymentCallbackUrl({}), 'http://localhost:3000/orders');
  assert.equal(
    paymentCallbackUrl({ NEXT_PUBLIC_APP_URL: 'https://shara.example/' }),
    'https://shara.example/orders'
  );
});

test('normalizeDatabaseUrl strips TLS params so the pinned CA is what verifies the server', () => {
  // The pooler URL loses its sslmode: getPool() attaches the pinned Supabase
  // root CA explicitly, and pg lets a connection string override an explicit ssl
  // option - so an sslmode left in the URL would discard the pinned root. (With
  // pg 8.23 sslmode=require is verified against Node's trust store and fails:
  // Supabase's chain roots at its own self-signed CA.)
  assert.equal(
    normalizeDatabaseUrl(
      'postgresql://app_api.ref:pw@aws-1-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require'
    ),
    'postgresql://app_api.ref:pw@aws-1-us-east-2.pooler.supabase.com:5432/postgres'
  );
  assert.equal(
    normalizeDatabaseUrl(
      'postgresql://u:p@h:5432/db?pool_mode=session&sslmode=verify-full&sslrootcert=/tmp/ca.pem'
    ),
    'postgresql://u:p@h:5432/db?pool_mode=session'
  );
  // An explicit sslmode=disable is honoured (local, non-TLS database).
  assert.equal(
    normalizeDatabaseUrl('postgresql://u:p@h:5432/db?sslmode=disable'),
    'postgresql://u:p@h:5432/db?sslmode=disable'
  );
  assert.equal(normalizeDatabaseUrl(''), null);
  assert.equal(normalizeDatabaseUrl(undefined), null);
  assert.equal(normalizeDatabaseUrl('not a url'), null);
  assert.equal(normalizeDatabaseUrl('mysql://u:p@h:5432/db'), null);

  assert.equal(databaseConfigured({}), false);
  assert.equal(databaseConfigured({ DATABASE_URL: '  ' }), false);
  assert.equal(databaseConfigured({ DATABASE_URL: 'postgresql://u:p@h:5432/db' }), true);
  assert.equal(databaseConfigured({ DATABASE_URL: 'not a url' }), false);
  // The old settlement-only variable is not read any more.
  assert.equal(databaseConfigured({ PAYMENTS_DATABASE_URL: 'postgresql://u:p@h:5432/db' }), false);
});

test('database TLS pins the Supabase root CA and always verifies the server', () => {
  const ssl = databaseSsl({});
  assert.equal(ssl.rejectUnauthorized, true);
  assert.match(ssl.ca, /^-----BEGIN CERTIFICATE-----/);
  assert.match(ssl.ca, /-----END CERTIFICATE-----$/);
  // An operator-supplied PEM replaces the pinned root without a code change.
  const override = databaseSsl({
    DATABASE_CA: '  -----BEGIN CERTIFICATE-----X-----END CERTIFICATE-----  '
  });
  assert.equal(override.ca, '-----BEGIN CERTIFICATE-----X-----END CERTIFICATE-----');
  assert.equal(override.rejectUnauthorized, true);
});

test('initializeTransaction posts the order amount and refuses non-https checkout urls', async () => {
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push({ url, options });
    const body = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/abc123',
          access_code: 'abc123',
          reference: body.reference
        }
      })
    };
  };

  const result = await initializeTransaction({
    email: 'ada@example.com',
    amountCents: 1250000,
    currency: 'NGN',
    reference: REFERENCE,
    callbackUrl: 'https://shara.example/orders',
    metadata: { order_id: ORDER_ID },
    channels: ['card'],
    secret: 'sk_test_x',
    fetchImpl
  });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://api.paystack.co/transaction/initialize');
  assert.equal(seen[0].options.method, 'POST');
  assert.equal(seen[0].options.headers.Authorization, 'Bearer sk_test_x');
  const sent = JSON.parse(seen[0].options.body);
  assert.equal(sent.amount, 1250000);
  assert.equal(sent.currency, 'NGN');
  assert.equal(sent.reference, REFERENCE);
  assert.equal(sent.callback_url, 'https://shara.example/orders');
  assert.deepEqual(sent.metadata, { order_id: ORDER_ID });
  assert.deepEqual(sent.channels, ['card']);
  assert.equal(result.authorizationUrl, 'https://checkout.paystack.com/abc123');
  assert.equal(result.accessCode, 'abc123');
  assert.equal(result.reference, REFERENCE);

  // A checkout url that is not https is a gateway error, never a redirect target.
  await assert.rejects(
    () =>
      initializeTransaction({
        email: 'ada@example.com',
        amountCents: 1,
        currency: 'NGN',
        reference: REFERENCE,
        callbackUrl: 'https://shara.example/orders',
        secret: 'sk_test_x',
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ status: true, data: { authorization_url: 'http://paystack.example/abc' } })
        })
      }),
    (error) => error.code === 'PAYSTACK_ERROR'
  );

  // A 4xx from Paystack surfaces its own message so the customer is told why.
  await assert.rejects(
    () =>
      initializeTransaction({
        email: 'ada@example.com',
        amountCents: 1,
        currency: 'NGN',
        reference: REFERENCE,
        callbackUrl: 'https://shara.example/orders',
        secret: 'sk_test_x',
        fetchImpl: async () => ({
          ok: false,
          status: 400,
          json: async () => ({ status: false, message: 'Currency not supported by merchant' })
        })
      }),
    /Currency not supported by merchant/
  );
});

test('verifyTransaction separates an unknown reference from a gateway outage', async () => {
  const fetchImpl = async (url) => {
    assert.equal(url, `https://api.paystack.co/transaction/verify/${REFERENCE}`);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        data: { reference: REFERENCE, status: 'success', amount: 1250000, currency: 'NGN' }
      })
    };
  };
  const verified = await verifyTransaction(REFERENCE, { secret: 'sk_test_x', fetchImpl });
  assert.equal(verified.reference, REFERENCE);
  assert.equal(verified.status, 'success');
  assert.equal(verified.amountCents, 1250000);

  // Paystack does not know the reference: unknown, not a failed payment.
  assert.equal(
    await verifyTransaction(REFERENCE, {
      secret: 'sk_test_x',
      fetchImpl: async () => ({
        ok: false,
        status: 404,
        json: async () => ({ status: false, message: 'Transaction reference not found' })
      })
    }),
    null
  );

  // A 5xx or an unreachable host is an outage: the caller must retry, not fail
  // the order. Both carry PAYSTACK_ERROR so the API answers 502.
  await assert.rejects(
    () =>
      verifyTransaction(REFERENCE, {
        secret: 'sk_test_x',
        fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ status: false }) })
      }),
    (error) => error.code === 'PAYSTACK_ERROR' && error.status === 503
  );
  await assert.rejects(
    () =>
      verifyTransaction(REFERENCE, {
        secret: 'sk_test_x',
        fetchImpl: async () => {
          throw new Error('getaddrinfo ENOTFOUND api.paystack.co');
        }
      }),
    (error) => error.code === 'PAYSTACK_ERROR' && error.status === 0
  );
});

test('mismatchNote records what the gateway confirmed against the order total', () => {
  const verified = { status: 'success', amountCents: 10, currency: 'NGN' };

  // Settlement result from mark_order_paid(): it echoes the expected figures.
  const fromSettlement = mismatchNote(
    verified,
    { status: 'amount_mismatch', expected_amount: 500000, expected_currency: 'NGN' },
    'SB-1234abcd-0123456789abcdef01234567'
  );
  assert.match(fromSettlement, /Gateway confirmed NGN 0\.10/);
  assert.match(fromSettlement, /but the order total is NGN 5000\.00/);
  assert.match(fromSettlement, /the order was not marked paid/);
  assert.match(fromSettlement, /SB-1234abcd-0123456789abcdef01234567/);

  // Order-row figures built by the verify route.
  assert.match(
    mismatchNote(verified, { expected_amount: 25000, expected_currency: 'usd' }, 'SB-X'),
    /but the order total is USD 250\.00/
  );

  // No order figures at hand (the webhook path): it still says what happened.
  const blind = mismatchNote(verified, null, 'SB-X');
  assert.match(blind, /Gateway confirmed NGN 0\.10 for SB-X/);
  assert.match(blind, /does not match the order total/);

  // A missing amount or currency never reads as "NaN" or crashes.
  const vague = mismatchNote({ status: 'success' }, null, 'SB-X');
  assert.match(vague, /Gateway confirmed unknown currency an unknown amount/);
  assert.doesNotMatch(vague, /NaN|undefined|null/);
  assert.ok(mismatchNote(verified, null, 'SB-' + 'x'.repeat(600)).length <= 500);
});

test('orderPaymentWindowMinutes defaults to two hours and never drops below one', () => {
  assert.equal(orderPaymentWindowMinutes({}), 120);
  assert.equal(orderPaymentWindowMinutes({ ORDER_PAYMENT_WINDOW_MINUTES: 'not-a-number' }), 120);
  assert.equal(orderPaymentWindowMinutes({ ORDER_PAYMENT_WINDOW_MINUTES: '0' }), 120);
  assert.equal(orderPaymentWindowMinutes({ ORDER_PAYMENT_WINDOW_MINUTES: '-30' }), 120);
  // A shorter window than the sweep allows is clamped by the same floor.
  assert.equal(orderPaymentWindowMinutes({ ORDER_PAYMENT_WINDOW_MINUTES: '5' }), 60);
  assert.equal(orderPaymentWindowMinutes({ ORDER_PAYMENT_WINDOW_MINUTES: '180' }), 180);
});

// ---------------------------------------------------------------------------
// Order money rules (order-rules.js) - the old SQL order_totals() /
// order_delivery_fee() functions, now pure JavaScript in the service.
// ---------------------------------------------------------------------------

test('deliveryFee charges the per-currency flat fee until the free threshold is reached', () => {
  const settings = {
    ngn_delivery_fee: 2500,
    ngn_free_delivery_threshold: 100000,
    usd_delivery_fee: 9.99,
    usd_free_delivery_threshold: 150
  };
  assert.equal(deliveryFee(50000, 'NGN', settings), 2500);
  assert.equal(deliveryFee(99999.99, 'NGN', settings), 2500);
  // Exactly at the threshold (>=) delivery is free.
  assert.equal(deliveryFee(100000, 'NGN', settings), 0);
  assert.equal(deliveryFee(149.99, 'USD', settings), 9.99);
  assert.equal(deliveryFee(150, 'USD', settings), 0);
  // A cleared (null) threshold disables free delivery for that currency.
  assert.equal(deliveryFee(500000, 'NGN', { ...settings, ngn_free_delivery_threshold: null }), 2500);
  // Blank/unknown currency quotes the Naira rule, like the SQL did.
  assert.equal(deliveryFee(50000, '', settings), 2500);
  assert.equal(deliveryFee(50000, undefined, settings), 2500);
  // Numeric strings straight from a store_settings row work too.
  assert.equal(
    deliveryFee(50000, 'NGN', { ngn_delivery_fee: '2500.00', ngn_free_delivery_threshold: null }),
    2500
  );
});

test('orderTotals rounds to the cent and reports the free-delivery threshold', () => {
  const settings = {
    ngn_delivery_fee: 0,
    ngn_free_delivery_threshold: null,
    usd_delivery_fee: 9.99,
    usd_free_delivery_threshold: 150
  };
  assert.deepEqual(orderTotals(120.5, 'USD', settings), {
    subtotal: 120.5,
    tax: 0,
    delivery_fee: 9.99,
    total: 130.49,
    free_delivery_threshold: 150
  });
  assert.deepEqual(orderTotals(150, 'USD', settings), {
    subtotal: 150,
    tax: 0,
    delivery_fee: 0,
    total: 150,
    free_delivery_threshold: 150
  });
  // Naira defaults: no fee, no threshold.
  assert.deepEqual(orderTotals(42000, 'NGN', settings), {
    subtotal: 42000,
    tax: 0,
    delivery_fee: 0,
    total: 42000,
    free_delivery_threshold: null
  });
  // Binary floating-point noise is cleaned up (19.99 + 0.1 is 20.09).
  assert.equal(orderTotals(19.99, 'NGN', { ngn_delivery_fee: 0.1 }).total, 20.09);
  // A missing subtotal or settings row never produces NaN.
  assert.deepEqual(orderTotals(null, 'NGN', null), {
    subtotal: 0,
    tax: 0,
    delivery_fee: 0,
    total: 0,
    free_delivery_threshold: null
  });
});

test('roundMoney and the currency helpers normalise to cents and known codes', () => {
  assert.equal(roundMoney(19.99 + 0.1), 20.09);
  assert.equal(roundMoney('12500.5'), 12500.5);
  assert.equal(roundMoney(NaN), 0);
  assert.equal(normalizeOrderCurrency('usd'), 'USD');
  assert.equal(normalizeOrderCurrency(' EUR '), 'NGN');
  assert.equal(normalizeOrderCurrency(undefined, 'USD'), 'USD');
  assert.equal(currencyLabel('NGN'), 'Nigerian Naira (NGN)');
  assert.equal(currencyLabel('USD'), 'US Dollar (USD)');
});

// ---------------------------------------------------------------------------
// Profile bootstrap (accounts.js) - the old handle_new_user() trigger.
// ---------------------------------------------------------------------------

test('profileNamesFromUser derives the same names the signup trigger did', () => {
  // Explicit metadata wins.
  assert.deepEqual(
    profileNamesFromUser({
      email: 'ada@example.com',
      user_metadata: { first_name: ' Ada ', last_name: ' Lovelace ' }
    }),
    { first_name: 'Ada', last_name: 'Lovelace' }
  );
  // Otherwise full_name is split on the first space.
  assert.deepEqual(
    profileNamesFromUser({ email: 'x@example.com', user_metadata: { full_name: 'Grace Hopper' } }),
    { first_name: 'Grace', last_name: 'Hopper' }
  );
  // Then the local part of the email, then the literal 'customer'.
  assert.deepEqual(profileNamesFromUser({ email: 'kemi@example.com', user_metadata: {} }), {
    first_name: 'kemi',
    last_name: ''
  });
  assert.deepEqual(profileNamesFromUser({ email: null, user_metadata: {} }), {
    first_name: 'customer',
    last_name: ''
  });
  assert.deepEqual(profileNamesFromUser(null), { first_name: 'customer', last_name: '' });
});

test('cronRequestAuthorized accepts only the configured CRON_SECRET', () => {
  const env = { CRON_SECRET: 'cron-secret-value' };
  const call = (authorization) =>
    cronRequestAuthorized({ headers: authorization === undefined ? {} : { authorization } }, env);

  assert.deepEqual(call('Bearer cron-secret-value'), { ok: true });
  // The scheme is case-insensitive and surrounding whitespace is ignored; the
  // secret itself is compared exactly.
  assert.deepEqual(call('bearer   cron-secret-value  '), { ok: true });
  assert.deepEqual(call('Bearer cron-secret-value '), { ok: true });
  // A secret with a trailing newline (a common copy/paste accident) is trimmed
  // on the server side too, so the header still matches.
  assert.deepEqual(
    cronRequestAuthorized(
      { headers: { authorization: 'Bearer cron-secret-value' } },
      { CRON_SECRET: ' cron-secret-value\n' }
    ),
    { ok: true }
  );

  // Wrong secret - shorter, same length, or a different prefix all fail alike.
  assert.deepEqual(call('Bearer cron-secret-valu'), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call('Bearer cron-secret-valuf'), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call('Bearer not-the-secret!'), { ok: false, code: 'CRON_UNAUTHORIZED' });
  // Missing, blank, or non-Bearer headers are refused the same way.
  assert.deepEqual(call(undefined), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call(''), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call('Bearer'), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call('Basic cron-secret-value'), { ok: false, code: 'CRON_UNAUTHORIZED' });
  assert.deepEqual(call('cron-secret-value'), { ok: false, code: 'CRON_UNAUTHORIZED' });

  // No CRON_SECRET on the deployment: nothing can match, and the code says so.
  assert.deepEqual(
    cronRequestAuthorized({ headers: { authorization: 'Bearer anything' } }, {}),
    { ok: false, code: 'CRON_NOT_CONFIGURED' }
  );
  assert.deepEqual(
    cronRequestAuthorized({ headers: { authorization: 'Bearer  ' } }, { CRON_SECRET: '   ' }),
    { ok: false, code: 'CRON_NOT_CONFIGURED' }
  );
});

// The 401 paths never reach the database, so they can be exercised for real
// without a connection: they prove the route exists and is guarded.
test('GET /api/cron/expire-orders refuses callers without the cron secret', async () => {
  const saved = process.env.CRON_SECRET;
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const call = (headers) =>
    fetch(`http://127.0.0.1:${port}/api/cron/expire-orders`, { headers: headers || {} });

  try {
    delete process.env.CRON_SECRET;
    const unconfigured = await call({ authorization: 'Bearer guess' });
    assert.equal(unconfigured.status, 401);
    assert.equal((await unconfigured.json()).code, 'CRON_NOT_CONFIGURED');

    process.env.CRON_SECRET = 'test-cron-secret';
    const anonymous = await call();
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).code, 'CRON_UNAUTHORIZED');

    const wrong = await call({ authorization: 'Bearer test-cron-secre' });
    assert.equal(wrong.status, 401);
    const body = await wrong.json();
    assert.equal(body.code, 'CRON_UNAUTHORIZED');
    assert.equal(body.error, 'A valid cron secret is required.');
  } finally {
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close();
  }
});

// The photo an order line keeps, i.e. the picture the customer was shown. The
// product page picks it the same way: chosen colour's swatch photo, then the
// hero, then the first gallery photo, then any colour photo. The hero column is
// optional on create, so an admin product can have only gallery/swatch photos.
test('an order line snapshots the photo the product page was showing', () => {
  const { linePhotoUrl } = require('../orders');

  const hero = 'https://cdn.test/hero.jpg';
  const ivory = 'https://cdn.test/ivory.jpg';
  const black = 'https://cdn.test/black.jpg';
  const product = {
    image_url: hero,
    color_variants: [
      { name: 'Ivory', hex: '#fffff0', image_url: ivory },
      { name: 'Black', hex: '#000000', image_url: black }
    ]
  };

  // No colour picked: the hero, exactly like the product card.
  assert.equal(linePhotoUrl(product, {}), hero);
  // A picked colour that has its own photo wins over the hero (Shopify's
  // "variant image" rule). Case and the British spelling of the key both work.
  assert.equal(linePhotoUrl(product, { color: 'ivory' }), ivory);
  assert.equal(linePhotoUrl(product, { colour: 'Black' }), black);
  // A colour with no photo of its own falls back to the hero, not to nothing.
  assert.equal(linePhotoUrl(product, { color: 'Sage' }), hero);

  // No hero (image_url is optional on create): first gallery photo.
  const galleryOnly = { image_url: null, color_variants: [] };
  assert.equal(linePhotoUrl(galleryOnly, {}, ['https://cdn.test/g1.jpg', 'g2']), 'https://cdn.test/g1.jpg');
  // No hero and no gallery: a colour photo is still a picture of the product.
  assert.equal(linePhotoUrl({ image_url: null, color_variants: product.color_variants }, {}), ivory);
  // A product with no photo anywhere keeps a null photo rather than a wrong one.
  assert.equal(linePhotoUrl({ image_url: '   ', color_variants: [] }, {}, []), null);
});

test('resolveLinePhoto reads the gallery only when the product row has no photo', async () => {
  const { resolveLinePhoto } = require('../orders');

  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: [{ url: 'https://cdn.test/gallery-first.jpg' }, { url: 'https://cdn.test/later.jpg' }] };
    }
  };

  // Hero present: no extra round trip, the row is enough.
  const withHero = await resolveLinePhoto(client, { id: 'p1', image_url: 'h', color_variants: [] }, {});
  assert.equal(withHero, 'h');
  assert.equal(queries.length, 0);

  // Gallery-only product: one query, primary row first, then sort order.
  const fromGallery = await resolveLinePhoto(
    client,
    { id: 'p2', image_url: null, color_variants: [] },
    {}
  );
  assert.equal(fromGallery, 'https://cdn.test/gallery-first.jpg');
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['p2']);
  assert.match(queries[0].sql, /from public\.product_images\s+where product_id = \$1/);
  assert.match(queries[0].sql, /order by is_primary desc, sort_order asc/);
});

// The whole public product page, frozen onto the line. The admin can add any of
// these details (specs, description, care, swatches, category) and the order
// must keep them; anything left blank is simply absent, and nothing the
// storefront hides (stock, flags, reviews) is stored.
test('an order line snapshots every public detail of the product', () => {
  const { lineProductSnapshot } = require('../orders');

  const snapshot = lineProductSnapshot(
    {
      name: 'Ivory Stripe Sheet',
      slug: 'ivory-stripe-sheet',
      sku: '   ',
      brand: 'Shara',
      category_name: 'Beddings',
      short_description: '',
      description: 'Long-staple cotton in a woven stripe.',
      material: null,
      size: 'King',
      color: 'Ivory',
      pattern: 'Striped',
      care_instructions: 'Machine wash cold.',
      thread_count: 400,
      price: '12500.00',
      compare_at_price: '15000.00',
      currency: 'NGN',
      stock_quantity: 4,
      is_active: true,
      is_featured: false,
      show_on_homepage: true,
      color_variants: [
        { name: 'Ivory', hex: '#f4f1ea', image_url: 'https://cdn.test/a-gallery-1.jpg' },
        { name: 'ivory', hex: '#000000' },
        { name: '  ' },
        null,
        { name: 'Grey' }
      ]
    },
    'https://cdn.test/a-gallery-1.jpg'
  );

  assert.deepEqual(snapshot, {
    name: 'Ivory Stripe Sheet',
    slug: 'ivory-stripe-sheet',
    brand: 'Shara',
    category: 'Beddings',
    description: 'Long-staple cotton in a woven stripe.',
    size: 'King',
    color: 'Ivory',
    pattern: 'Striped',
    care_instructions: 'Machine wash cold.',
    image_url: 'https://cdn.test/a-gallery-1.jpg',
    thread_count: 400,
    price: 12500,
    compare_at_price: 15000,
    currency: 'NGN',
    // Duplicate and nameless swatches are dropped, the rest keep name/hex/photo.
    color_variants: [
      { name: 'Ivory', hex: '#f4f1ea', image_url: 'https://cdn.test/a-gallery-1.jpg' },
      { name: 'Grey' }
    ]
  });

  // The blanks are missing keys, not nulls, and hidden columns never leak in.
  for (const key of ['sku', 'short_description', 'material', 'stock_quantity', 'is_active', 'is_featured', 'show_on_homepage']) {
    assert.ok(!(key in snapshot), `snapshot should not carry ${key}`);
  }

  // A product the admin barely filled in snapshots only what exists - no hero,
  // no specs, no swatches: just the name the line already had to have.
  assert.deepEqual(lineProductSnapshot({ name: 'Plain', color_variants: [] }, null), {
    name: 'Plain'
  });
});

// A line whose product row was deleted answers with its own snapshot, flagged as
// a dead reference (Shopify's productExists) - the columns are the fallback for
// lines written before the snapshot column existed.
test('a deleted product still answers from the line snapshot', () => {
  const { historicProduct } = require('../orders');

  const line = {
    product_name: 'Ivory Stripe Sheet',
    product_slug: 'ivory-stripe-sheet',
    product_sku: null,
    product_brand: 'Shara',
    product_size: 'King',
    product_color: 'Ivory',
    product_image_url: 'https://cdn.test/a-gallery-1.jpg',
    price: 11999,
    product_snapshot: {
      name: 'Ivory Stripe Sheet',
      material: 'Cotton',
      thread_count: 400,
      care_instructions: 'Machine wash cold.',
      color_variants: [{ name: 'Ivory', hex: '#f4f1ea' }],
      price: 12500,
      image_url: 'https://cdn.test/a-gallery-1.jpg'
    }
  };

  const product = historicProduct(line);
  assert.equal(product.id, null);
  assert.equal(product.deleted, true);
  // The snapshot carries the detail the columns never had…
  assert.equal(product.material, 'Cotton');
  assert.equal(product.thread_count, 400);
  assert.equal(product.care_instructions, 'Machine wash cold.');
  assert.deepEqual(product.color_variants, [{ name: 'Ivory', hex: '#f4f1ea' }]);
  // …and the price that was charged wins over the catalogue price it recorded.
  assert.equal(product.price, 11999);
  // Column values stand when the snapshot does not carry the key.
  assert.equal(product.brand, 'Shara');
  assert.equal(product.size, 'King');
  assert.equal(product.slug, 'ivory-stripe-sheet');

  // A line written before product_snapshot existed still names itself.
  const { product_snapshot: _ignored, ...legacy } = line;
  const old = historicProduct(legacy);
  assert.equal(old.name, 'Ivory Stripe Sheet');
  assert.equal(old.size, 'King');
  assert.equal(old.image_url, 'https://cdn.test/a-gallery-1.jpg');
  assert.equal(old.deleted, true);
  // No name and no snapshot: there is nothing truthful to show, so null.
  assert.equal(historicProduct({ product_name: null, price: 1 }), null);
});
