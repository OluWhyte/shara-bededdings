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
  assert.match(schema, /v_totals := public\.order_totals\(v_subtotal, v_currency\)/i);
});

test('delivery fee is read from store_settings and snapshotted on each order', () => {
  const settingsStart = schema.indexOf('create table if not exists public.store_settings');
  assert.ok(settingsStart !== -1, 'store_settings table definition not found');
  const settingsTable = schema.slice(settingsStart, settingsStart + 1200);
  assert.match(settingsTable, /id smallint primary key default 1 check \(id = 1\)/i);
  assert.match(settingsTable, /ngn_delivery_fee decimal\(10, 2\) not null default 0/i);
  assert.match(settingsTable, /usd_delivery_fee decimal\(10, 2\) not null default 9\.99/i);
  assert.match(settingsTable, /ngn_free_delivery_threshold decimal\(10, 2\)/i);
  assert.match(settingsTable, /usd_free_delivery_threshold decimal\(10, 2\)/i);

  assert.match(schema, /create or replace function public\.order_delivery_fee\(/i);
  assert.match(schema, /left join public\.store_settings s on s\.id = 1/i);
  assert.match(
    schema,
    /'delivery_fee', public\.order_delivery_fee\(p_subtotal, p_currency\)/i
  );
  assert.match(schema, /'free_delivery_threshold'/i);
  assert.match(schema, /orders rename column shipping to delivery_fee/i);
  assert.match(schema, /orders rename column shipping_address to delivery_address/i);
  assert.match(schema, /add column if not exists delivery_address jsonb/i);
  assert.match(schema, /delivery_fee, total,/i);
  assert.match(schema, /\(v_totals ->> 'delivery_fee'\)::numeric/i);
});

test('store_settings is a public-read, admin-write singleton', () => {
  assert.match(policies, /alter table public\.store_settings enable row level security/i);
  assert.match(
    policies,
    /create policy store_settings_read on public\.store_settings\s+for select to anon, authenticated/i
  );
  assert.match(
    policies,
    /create policy store_settings_admin_write on public\.store_settings[\s\S]*?using \(public\.is_admin\(\)\)[\s\S]*?with check \(public\.is_admin\(\)\)/i
  );
  assert.match(
    policies,
    /revoke all on function public\.order_delivery_fee\(numeric, text\) from public, anon/i
  );
  assert.match(
    policies,
    /grant execute on function public\.order_delivery_fee\(numeric, text\) to authenticated/i
  );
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

test('profiles.address is an idempotent JSONB upgrade with an object check', () => {
  const start = schema.indexOf('create table if not exists public.profiles');
  const end = schema.indexOf('-- Categories for beddings', start);
  assert.ok(start !== -1 && end > start, 'profiles table definition not found');
  assert.match(schema.slice(start, end), /address jsonb/);
  assert.match(schema, /alter table public\.profiles add column if not exists address jsonb/i);
  assert.match(schema, /add constraint profiles_address_object_check/i);
  assert.match(schema, /jsonb_typeof\(address\) = 'object'/i);
});

test('products.color_variants is an idempotent JSONB upgrade', () => {
  const start = schema.indexOf('create table if not exists public.products');
  const end = schema.indexOf('-- Product images/gallery', start);
  assert.ok(start !== -1 && end > start, 'products table definition not found');
  assert.match(
    schema.slice(start, end),
    /color_variants jsonb not null default '\[\]'::jsonb/i
  );
  assert.match(
    schema,
    /alter table public\.products add column if not exists color_variants jsonb not null default '\[\]'::jsonb/i
  );
});

test('products.show_on_homepage is an idempotent boolean upgrade', () => {
  const start = schema.indexOf('create table if not exists public.products');
  const end = schema.indexOf('-- Curated homepage carousel placements', start);
  assert.ok(start !== -1 && end > start, 'products table definition not found');
  assert.match(
    schema.slice(start, end),
    /show_on_homepage boolean not null default true/i
  );
  assert.match(
    schema,
    /alter table public\.products add column if not exists show_on_homepage boolean not null default true/i
  );
});

test('products and orders store currency with an NGN default and NGN/USD check', () => {
  const productsStart = schema.indexOf('create table if not exists public.products');
  const productsEnd = schema.indexOf('-- Curated homepage carousel placements', productsStart);
  assert.ok(productsStart !== -1 && productsEnd > productsStart, 'products table not found');
  assert.match(
    schema.slice(productsStart, productsEnd),
    /currency text not null default 'NGN' check \(currency in \('NGN', 'USD'\)\)/i
  );
  assert.match(
    schema,
    /alter table public\.products add column if not exists currency text not null default 'NGN'/i
  );
  assert.match(schema, /add constraint products_currency_check check \(currency in \('NGN', 'USD'\)\)/i);

  const ordersStart = schema.indexOf('create table if not exists public.orders');
  const ordersEnd = schema.indexOf('-- Order items (line items within each order)', ordersStart);
  assert.ok(ordersStart !== -1 && ordersEnd > ordersStart, 'orders table not found');
  assert.match(
    schema.slice(ordersStart, ordersEnd),
    /currency text not null default 'NGN' check \(currency in \('NGN', 'USD'\)\)/i
  );
  assert.match(
    schema,
    /alter table public\.orders add column if not exists currency text not null default 'NGN'/i
  );
  assert.match(schema, /add constraint orders_currency_check check \(currency in \('NGN', 'USD'\)\)/i);
});

test('create_order rejects mixed-currency carts and records the order currency', () => {
  assert.match(schema, /All items in one order must use the same currency/i);
  assert.match(schema, /payment_status, currency/i);
  assert.match(schema, /coalesce\(v_currency, 'NGN'\)/i);
});

test('product_sections is a constrained, RLS-protected placement table', () => {
  assert.match(schema, /create table if not exists public\.product_sections/i);
  assert.match(
    schema,
    /section text not null check \(section in \('best_of_sale', 'new_trending', 'shop_the_look'\)\)/i
  );
  assert.match(schema, /primary key \(product_id, section\)/i);
  assert.match(policies, /alter table public\.product_sections enable row level security/i);
  assert.match(
    policies,
    /create policy product_sections_read on public\.product_sections\s+for select to anon, authenticated/i
  );
  assert.match(
    policies,
    /create policy product_sections_admin_write on public\.product_sections[\s\S]*?using \(public\.is_admin\(\)\)[\s\S]*?with check \(public\.is_admin\(\)\)/i
  );
});

test('landing page content is a public-read, admin-write singleton', () => {
  assert.match(schema, /create table if not exists public\.landing_page_content/i);
  assert.match(schema, /id smallint primary key default 1 check \(id = 1\)/i);
  assert.match(schema, /insert into public\.landing_page_content \(id\) values \(1\)/i);
  assert.match(policies, /alter table public\.landing_page_content enable row level security/i);
  assert.match(
    policies,
    /create policy landing_page_content_read on public\.landing_page_content\s+for select to anon, authenticated/i
  );
  assert.match(
    policies,
    /create policy landing_page_content_admin_write on public\.landing_page_content[\s\S]*?using \(public\.is_admin\(\)\)[\s\S]*?with check \(public\.is_admin\(\)\)/i
  );
});

test('product-page-only fields are optional for the admin', () => {
  const start = schema.indexOf('create table if not exists public.products');
  const end = schema.indexOf('-- Curated homepage carousel placements', start);
  assert.ok(start !== -1 && end > start, 'products table definition not found');
  const productsTable = schema.slice(start, end);
  // A product card only needs name/price/photo, so blanks stay blank instead of
  // forcing the admin to invent a size, colour or description.
  assert.match(productsTable, /description text,/);
  assert.match(productsTable, /size text,/);
  assert.match(productsTable, /color text,/);
  assert.doesNotMatch(productsTable, /description text not null/i);
  assert.doesNotMatch(productsTable, /size text not null/i);
  assert.doesNotMatch(productsTable, /color text not null/i);
  assert.match(schema, /alter table public\.products alter column description drop not null;/i);
  assert.match(schema, /alter table public\.products alter column size drop not null;/i);
  assert.match(schema, /alter table public\.products alter column color drop not null;/i);
});

test('admin user directory functions are SECURITY DEFINER and gated by is_admin()', () => {
  const start = policies.indexOf('create or replace function public.admin_list_users');
  assert.ok(start !== -1, 'admin_list_users not found in policies.sql');
  const section = policies.slice(start);

  assert.match(section, /create or replace function public\.admin_set_user_role\(/i);
  // auth.users is only reachable through these definer helpers.
  assert.match(section, /from auth\.users u/i);
  assert.match(section, /security definer/i);
  // Both check the signed JWT claim themselves, so a non-admin calling the RPC
  // straight through PostgREST gets nothing.
  assert.match(section, /where public\.is_admin\(\)/i);
  assert.match(section, /if not public\.is_admin\(\) then/i);
  // An admin cannot demote themselves out of the panel.
  assert.match(section, /p_user_id = auth\.uid\(\) and v_role <> 'admin'/i);
  // The search term is matched, never interpolated.
  assert.match(section, /position\(/i);

  assert.match(policies, /revoke all on function public\.admin_list_users\(text, uuid\) from public, anon/i);
  assert.match(policies, /grant execute on function public\.admin_list_users\(text, uuid\) to authenticated/i);
  assert.match(policies, /revoke all on function public\.admin_set_user_role\(uuid, text\) from public, anon/i);
  assert.match(policies, /grant execute on function public\.admin_set_user_role\(uuid, text\) to authenticated/i);
});

test('reviews derive verified_purchase and reviewer_name server-side', () => {
  assert.match(schema, /create or replace function public\.reviews_enforce_server_fields\(\)/i);
  assert.match(schema, /new\.verified_purchase := exists/i);
  assert.match(schema, /o\.status = 'delivered'/i);
  assert.match(schema, /create trigger trg_reviews_server_fields/i);
});
