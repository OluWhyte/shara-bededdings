const test = require('node:test');
const assert = require('node:assert/strict');

// server.js throws at import time when Supabase env is missing. The helpers under
// test never touch the network, so placeholders are enough.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-key';

const app = require('../server');
const {
  isUuid,
  ilikeValue,
  parseProductPayload,
  storagePathFromPublicUrl,
  summarizeRatings
} = app.helpers;

test('isUuid accepts only canonical UUIDs', () => {
  assert.equal(isUuid('3f1c2a4e-5b6d-4c7e-8f90-123456789abc'), true);
  assert.equal(isUuid('3F1C2A4E-5B6D-4C7E-8F90-123456789ABC'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid('3f1c2a4e-5b6d-4c7e-8f90-123456789abc0'), false);
  assert.equal(isUuid(undefined), false);
  assert.equal(isUuid(42), false);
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

test('parseProductPayload keeps only supplied keys and coerces types', () => {
  // Partial update: price only, nothing else is nulled out.
  assert.deepEqual(parseProductPayload({ price: '129.99' }), { payload: { price: 129.99 } });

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

  // Unknown keys never reach the database payload.
  assert.deepEqual(parseProductPayload({ hacker: 'yes' }).payload, {});

  assert.equal(parseProductPayload({ price: 'abc' }).error, 'price must be a number');
  assert.equal(parseProductPayload({ price: -1 }).error, 'price cannot be negative');
  assert.equal(parseProductPayload({ stock_quantity: '-3' }).error, 'stock_quantity cannot be negative');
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
