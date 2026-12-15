const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Static guards on the SQL: these are the invariants that previous audits found
// broken, and they are easy to regress when the schema is edited by hand.
const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8');
const policies = fs.readFileSync(path.join(root, 'supabase', 'policies.sql'), 'utf8');

test('order_items.product_id is nullable so products with orders can be deleted', () => {
  assert.match(schema, /alter table public\.order_items alter column product_id drop not null/i);
  // Scope the check to the order_items table definition (cart_items has its own
  // product_id column, which is correctly NOT NULL).
  const start = schema.indexOf('create table if not exists public.order_items');
  const end = schema.indexOf('-- Size guide', start);
  assert.ok(start !== -1 && end > start, 'order_items table definition not found');
  const orderItemsTable = schema.slice(start, end);
  assert.match(orderItemsTable, /product_id uuid references public\.products\(id\) on delete set null/);
  assert.doesNotMatch(orderItemsTable, /product_id uuid not null/);
});

test('cart_items has a unique per-user, per-product index', () => {
  assert.match(
    schema,
    /create unique index if not exists idx_cart_items_user_product\s+on public\.cart_items \(user_id, product_id\)/i
  );
});

test('create_order is a single transaction that locks and decrements stock', () => {
  assert.match(schema, /create or replace function public\.create_order\(/i);
  assert.match(schema, /security definer/i);
  assert.match(schema, /for update/i);
  assert.match(schema, /stock_quantity = stock_quantity - v_quantity/i);
  assert.match(schema, /delete from public\.cart_items where user_id = v_user_id/i);
  // Totals come from the database helper, never from a caller-supplied total.
  assert.match(schema, /v_totals := public\.order_totals\(v_subtotal\)/i);
});

test('direct INSERT on orders and order_items is revoked, not just restricted', () => {
  assert.doesNotMatch(policies, /create policy orders_insert/i);
  assert.doesNotMatch(policies, /create policy order_items_insert/i);
  assert.match(policies, /revoke insert on public\.orders from anon, authenticated/i);
  assert.match(policies, /revoke insert on public\.order_items from anon, authenticated/i);
});

test('create_order is executable by authenticated only', () => {
  assert.match(
    policies,
    /revoke all on function public\.create_order\(jsonb, jsonb, jsonb, text, text, text, text\) from public, anon/i
  );
  assert.match(
    policies,
    /grant execute on function public\.create_order\(jsonb, jsonb, jsonb, text, text, text, text\) to authenticated/i
  );
});

test('reviews derive verified_purchase and reviewer_name server-side', () => {
  assert.match(schema, /create or replace function public\.reviews_enforce_server_fields\(\)/i);
  assert.match(schema, /new\.verified_purchase := exists/i);
  assert.match(schema, /o\.status = 'delivered'/i);
  assert.match(schema, /create trigger trg_reviews_server_fields/i);
});
