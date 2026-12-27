const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Static guards on the SQL and on the service-layer architecture. The database
// is DATA DEFINITIONS ONLY (tables, constraints, indexes, RLS policies) and the
// API service owns every operation inside a Postgres transaction. These tests
// are the invariants that keep that true - they are easy to regress when the
// schema or the service modules are edited by hand.
const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const schema = read('supabase/schema.sql');
const policies = read('supabase/policies.sql');
const apiRole = read('supabase/api_role.sql');
const dbModule = read('db.js');
const ordersModule = read('orders.js');
const paymentOpsModule = read('payment-ops.js');
const catalogModule = read('catalog.js');
const accountsModule = read('accounts.js');
const cartModule = read('cart.js');
const reviewsModule = read('reviews.js');
const serverSource = read('server.js');

const TABLES = [
  'profiles',
  'categories',
  'products',
  'product_sections',
  'product_images',
  'cart_items',
  'orders',
  'order_items',
  'reviews',
  'size_guide',
  'material_info',
  'landing_page_content',
  'store_settings'
];

// ---------------------------------------------------------------------------
// No triggers, no stored procedures: logic lives in the API service
// ---------------------------------------------------------------------------

test('schema.sql defines no triggers and no functions', () => {
  assert.doesNotMatch(schema, /create\s+(or\s+replace\s+)?function/i);
  assert.doesNotMatch(schema, /create\s+(or\s+replace\s+)?trigger/i);
  assert.doesNotMatch(schema, /returns\s+trigger/i);
});

test('the old trigger functions are dropped so existing databases are cleaned up', () => {
  assert.match(schema, /drop trigger if exists trg_orders_restore_stock on public\.orders/i);
  assert.match(schema, /drop function if exists public\.restore_stock_on_cancel\(\)/i);
  assert.match(schema, /drop trigger if exists trg_reviews_server_fields on public\.reviews/i);
  assert.match(schema, /drop function if exists public\.reviews_enforce_server_fields\(\)/i);
  assert.match(schema, /drop trigger if exists on_auth_user_created on auth\.users/i);
  assert.match(schema, /drop function if exists public\.handle_new_user\(\)/i);
  assert.match(schema, /drop function if exists public\.set_updated_at\(\)/i);
  for (const trigger of [
    'trg_profiles_updated_at',
    'trg_products_updated_at',
    'trg_cart_items_updated_at',
    'trg_orders_updated_at',
    'trg_landing_page_content_updated_at',
    'trg_store_settings_updated_at'
  ]) {
    assert.match(schema, new RegExp(`drop trigger if exists ${trigger} on public\\.`, 'i'));
  }
});

test('the old order and payment functions are dropped', () => {
  const dropped = [
    'create_order(jsonb, jsonb, jsonb, text, text, text, text)',
    'order_totals(numeric, text)',
    'order_delivery_fee(numeric, text)',
    'begin_payment(uuid)',
    'mark_order_paid(text, bigint, text, text, text, timestamptz)',
    'mark_payment_failed(text, text, text)',
    'expire_unpaid_orders(int)',
    'record_payment_checkout(uuid, text, text)'
  ];
  for (const signature of dropped) {
    assert.ok(
      schema.toLowerCase().includes(`drop function if exists public.${signature}`),
      `schema.sql should drop public.${signature}`
    );
  }
  assert.match(policies, /drop function if exists public\.admin_list_users\(text, uuid\)/i);
  assert.match(policies, /drop function if exists public\.admin_set_user_role\(uuid, text\)/i);
});

test('policies.sql keeps is_admin() as the only function (the RLS predicate)', () => {
  const functions = policies.match(/create or replace function/gi) || [];
  assert.equal(functions.length, 1);
  assert.match(policies, /create or replace function public\.is_admin\(\)/i);
  assert.doesNotMatch(policies, /create or replace function public\.admin_list_users/i);
  assert.doesNotMatch(policies, /create or replace function public\.admin_set_user_role/i);
});

// ---------------------------------------------------------------------------
// The API service owns each operation in one transaction
// ---------------------------------------------------------------------------

test('db.js exposes the single data path: a pool plus all-or-nothing transactions', () => {
  assert.match(dbModule, /new Pool\(/);
  assert.match(dbModule, /async function withTransaction\(work/);
  assert.match(dbModule, /await client\.query\('begin'\)/);
  assert.match(dbModule, /await client\.query\('commit'\)/);
  assert.match(dbModule, /await client\.query\('rollback'\)/);
  // Every write goes through the API's own role, never through PostgREST.
  assert.match(dbModule, /env && env\.DATABASE_URL/);
  assert.match(dbModule, /rejectUnauthorized: true/);
});

test('server.js has no PostgREST data access left (no .rpc, no req.db)', () => {
  assert.doesNotMatch(serverSource, /\.rpc\(/);
  assert.doesNotMatch(serverSource, /req\.db\b/);
  assert.doesNotMatch(
    serverSource,
    /\.from\('(orders|order_items|products|profiles|reviews|cart_items|store_settings|landing_page_content|size_guide|material_info|categories)'\)/
  );
  // The Supabase client is kept only for Auth (getUser) and Storage.
  assert.match(serverSource, /anonClient\.auth\.getUser/);
  assert.match(serverSource, /from\('product-images'\)/);
});

test('order creation locks products, decrements stock and clears the cart in one transaction', () => {
  assert.match(ordersModule, /async function createOrder\(actor, input = \{\}\)/);
  assert.match(ordersModule, /select \* from public\.products where id = \$1 for update/);
  assert.match(ordersModule, /stock_quantity = stock_quantity - \$1/);
  assert.match(ordersModule, /delete from public\.cart_items where user_id = \$1/);
  assert.match(ordersModule, /db\.withTransaction\(/);
  // Totals come from the store rules, never from the request body.
  assert.match(ordersModule, /rules\.orderTotals\(/);
  assert.doesNotMatch(ordersModule, /input\.total|body\.total/);
});

test('cancelling an order restores its stock exactly once, in the same transaction', () => {
  assert.match(ordersModule, /async function setOrderStatus\(orderId, updates = \{\}\)/);
  assert.match(ordersModule, /for update/);
  assert.match(ordersModule, /updates\.status === 'cancelled'/);
  assert.match(ordersModule, /order\.stock_reserved === true/);
  assert.match(ordersModule, /stock_reserved = false/);
  assert.match(ordersModule, /async function restockOrder\(client, orderId\)/);
  assert.match(ordersModule, /sum\(oi\.quantity\)::int as quantity/);
  assert.match(ordersModule, /stock_quantity = p\.stock_quantity \+ totals\.quantity/);
});

test('every order response carries the flattened customer name and delivery address', () => {
  // delivery_address is flattened once (ORDER_ADDRESS_COLUMNS) and every read and
  // write path selects it, so the admin panel, the customer history and checkout
  // all receive customer_name / delivery_* instead of reading the jsonb.
  assert.match(
    ordersModule,
    /const ORDER_ADDRESS_COLUMNS = `[\s\S]*as customer_name[\s\S]*as delivery_line1[\s\S]*as delivery_country[\s\S]*as delivery_phone`;/
  );
  assert.match(
    ordersModule,
    /const ORDER_SELECT = `select \*,\$\{ORDER_ADDRESS_COLUMNS\}[\s\S]*from public\.orders`;/
  );
  // Both list reads start from ORDER_SELECT, so they cannot drift apart.
  assert.match(
    ordersModule,
    /db\.query\(`\$\{ORDER_SELECT\} where user_id = \$1 order by created_at desc`/
  );
  assert.match(ordersModule, /let sql = ORDER_SELECT;/);
  // The insert (checkout) and the status update return the same shape as a read.
  const returning = ordersModule.match(/returning \*,?\s*\$\{ORDER_ADDRESS_COLUMNS\}/g) || [];
  assert.equal(
    returning.length,
    2,
    'createOrder and setOrderStatus must return the flattened delivery fields'
  );
});

test('the abandoned-checkout sweep cancels only unpaid orders that reserved stock', () => {
  assert.match(ordersModule, /async function expireUnpaidOrders\(minutes\)/);
  assert.match(ordersModule, /status = 'pending'/);
  assert.match(ordersModule, /payment_status in \('pending', 'failed'\)/);
  assert.match(ordersModule, /and stock_reserved/);
  assert.match(ordersModule, /for update skip locked/);
  assert.match(ordersModule, /Math\.max\(60,/);
  assert.match(ordersModule, /set status = 'cancelled', stock_reserved = false/);
});

test('the payment state machine lives in payment-ops.js, one transaction per outcome', () => {
  assert.match(paymentOpsModule, /async function beginPayment\(actor, orderId\)/);
  assert.match(paymentOpsModule, /async function recordPaymentCheckout\(/);
  assert.match(paymentOpsModule, /async function settleOrderPaid\(/);
  assert.match(paymentOpsModule, /async function settleOrderFailed\(/);
  // One live checkout per order, rows locked, references capped.
  assert.match(paymentOpsModule, /payment_started_at > now\(\) - interval '30 minutes'/);
  assert.match(paymentOpsModule, /MAX_PAYMENT_REFERENCES = 20/);
  // Settlement re-checks everything against the order row itself.
  assert.match(paymentOpsModule, /payment_references @> array\[\$1::text\]/);
  assert.match(paymentOpsModule, /order\.payment_status === 'paid'/);
  assert.match(paymentOpsModule, /expected = toCents\(order\.total\)/);
  assert.match(paymentOpsModule, /receivedCurrency\.toUpperCase\(\) !== String\(order\.currency\)/);
  assert.match(paymentOpsModule, /payment_status = 'failed'/);
  assert.match(
    paymentOpsModule,
    /status = case when status = 'pending' then 'processing' else status end/
  );
});

test('reviews derive verified_purchase and reviewer_name in the API, never from the body', () => {
  assert.match(reviewsModule, /async function createReview\(actor, input = \{\}\)/);
  assert.match(reviewsModule, /verified_purchase/);
  assert.match(reviewsModule, /reviewer_name/);
  assert.match(reviewsModule, /eligibility\.can_review/);
  assert.match(reviewsModule, /accounts\.getProfile\(actor\.id\)/);
});

test('profiles are created by the API on first sign-in (no auth.users trigger)', () => {
  assert.match(accountsModule, /async function ensureProfile\(user\)/);
  assert.match(accountsModule, /insert into public\.profiles \(id, first_name, last_name\)/);
  assert.match(accountsModule, /on conflict \(id\) do nothing/);
  assert.match(serverSource, /await accounts\.ensureProfile\(caller\.user\)/);
});

test('updated_at is written by the API on every update (no trigger)', () => {
  assert.match(accountsModule, /updated_at = now\(\)/);
  assert.match(catalogModule, /updated_at = now\(\)/);
  assert.match(cartModule, /updated_at = now\(\)/);
  assert.match(ordersModule, /updated_at = now\(\)/);
  assert.match(paymentOpsModule, /updated_at = now\(\)/);
});

// ---------------------------------------------------------------------------
// Tables, constraints and the public (anon / authenticated) RLS surface
// ---------------------------------------------------------------------------

test('order_items.product_id is nullable so products with orders can be deleted', () => {
  assert.match(schema, /alter table public\.order_items alter column product_id drop not null/i);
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

test('orders keep the payment columns, checks and the reference lookup index', () => {
  for (const column of [
    'payment_references text[] not null default',
    'payment_reference text',
    'payment_started_at timestamptz',
    'payment_checkout_url text',
    'payment_channel text',
    'payment_amount decimal(12, 2)',
    'payment_gateway_response text',
    'paid_at timestamptz',
    'stock_reserved boolean not null default false'
  ]) {
    assert.ok(schema.includes(column), `orders should keep: ${column}`);
  }
  assert.match(
    schema,
    /create index if not exists idx_orders_payment_references\s+on public\.orders using gin \(payment_references\)/i
  );
  assert.match(
    schema,
    /check \(status in \('pending','processing','shipped','delivered','cancelled'\)\)/
  );
  assert.match(schema, /check \(payment_status in \('pending','paid','failed','refunded'\)\)/);
});

test('products and orders store currency with an NGN default and NGN/USD check', () => {
  assert.match(schema, /currency text not null default 'NGN' check \(currency in \('NGN', 'USD'\)\)/i);
  assert.match(schema, /add constraint products_currency_check check \(currency in \('NGN', 'USD'\)\)/i);
  assert.match(schema, /add constraint orders_currency_check check \(currency in \('NGN', 'USD'\)\)/i);
});

test('profiles.address and products.color_variants are guarded JSONB upgrades', () => {
  assert.match(schema, /alter table public\.profiles add column if not exists address jsonb/i);
  assert.match(
    schema,
    /add constraint profiles_address_object_check\s+check \(address is null or jsonb_typeof\(address\) = 'object'\)/i
  );
  assert.match(
    schema,
    /alter table public\.products add column if not exists color_variants jsonb not null default '\[\]'::jsonb/i
  );
});

test('store_settings and landing_page_content are public-read, admin-write singletons', () => {
  assert.match(
    schema,
    /create table if not exists public\.store_settings \(\s+id smallint primary key default 1 check \(id = 1\)/i
  );
  assert.match(
    schema,
    /create table if not exists public\.landing_page_content \(\s+id smallint primary key default 1 check \(id = 1\)/i
  );
  assert.match(
    policies,
    /create policy store_settings_read on public\.store_settings\s+for select to anon, authenticated\s+using \(true\)/i
  );
  assert.match(
    policies,
    /create policy store_settings_admin_write on public\.store_settings\s+for all to authenticated\s+using \(public\.is_admin\(\)\)/i
  );
  assert.match(
    policies,
    /create policy landing_page_content_read on public\.landing_page_content\s+for select to anon, authenticated\s+using \(true\)/i
  );
  assert.match(
    policies,
    /create policy landing_page_content_admin_write on public\.landing_page_content\s+for all to authenticated\s+using \(public\.is_admin\(\)\)/i
  );
});

test('direct INSERT on orders and order_items stays revoked from the public key', () => {
  assert.match(policies, /revoke insert on public\.orders from anon, authenticated/i);
  assert.match(policies, /revoke insert on public\.order_items from anon, authenticated/i);
  assert.match(
    policies,
    /create policy orders_admin_update on public\.orders\s+for update to authenticated\s+using \(public\.is_admin\(\)\)/i
  );
});

test('reviews are no longer client-writable now that the server-field trigger is gone', () => {
  assert.match(policies, /revoke insert, update, delete on public\.reviews from anon, authenticated/i);
  assert.doesNotMatch(policies, /create policy reviews_insert_own/i);
  assert.doesNotMatch(policies, /create policy reviews_update_own/i);
});

test('row level security is enabled on every public table', () => {
  for (const table of TABLES) {
    assert.match(
      policies,
      new RegExp(`alter table public\\.${table} enable row level security`, 'i'),
      `RLS should be enabled on public.${table}`
    );
  }
});

test('anon and authenticated keep their narrow policies (public catalogue + own rows)', () => {
  assert.match(
    policies,
    /create policy products_read_public on public\.products\s+for select to anon\s+using \(is_active = true\)/i
  );
  assert.match(
    policies,
    /create policy products_read_auth on public\.products\s+for select to authenticated\s+using \(is_active = true or public\.is_admin\(\)\)/i
  );
  assert.match(
    policies,
    /create policy cart_items_own on public\.cart_items\s+for all to authenticated\s+using \(user_id = auth\.uid\(\)\)/i
  );
  assert.match(
    policies,
    /create policy orders_select on public\.orders\s+for select to authenticated\s+using \(user_id = auth\.uid\(\) or public\.is_admin\(\)\)/i
  );
  assert.match(
    policies,
    /create policy reviews_read on public\.reviews\s+for select to anon, authenticated\s+using \(true\)/i
  );
  assert.match(
    policies,
    /create policy profiles_select on public\.profiles\s+for select to authenticated\s+using \(id = auth\.uid\(\) or public\.is_admin\(\)\)/i
  );
  assert.match(policies, /grant execute on function public\.is_admin\(\) to anon, authenticated/i);
});

// ---------------------------------------------------------------------------
// app_api: the API service's own database role
// ---------------------------------------------------------------------------

test('api_role.sql creates a plain login role with no RLS bypass', () => {
  assert.match(apiRole, /create role app_api login password 'CHANGE-ME-STRONG-PASSWORD' noinherit/i);
  assert.match(apiRole, /alter role app_api set statement_timeout/i);
  assert.match(apiRole, /alter role app_api set idle_in_transaction_session_timeout/i);
  // The role creation grants no bypassrls / superuser attribute.
  assert.doesNotMatch(apiRole, /create role app_api[^;]*bypassrls/i);
  assert.doesNotMatch(apiRole, /create role app_api[^;]*superuser/i);
  // The old settlement-only role is retired.
  assert.equal(fs.existsSync(path.join(root, 'supabase', 'payment_role.sql')), false);
  assert.match(policies, /drop owned by payment_service/i);
  assert.match(policies, /drop role payment_service/i);
});

test('policies.sql grants app_api its tables, the account views and RLS policies', () => {
  assert.match(
    policies,
    /grant select, insert, update, delete on all tables in schema public to app_api/i
  );
  assert.match(policies, /grant select on public\.account_directory to app_api/i);
  assert.match(policies, /grant select, update on public\.account_roles to app_api/i);
  assert.match(policies, /grant execute on function public\.is_admin\(\) to app_api/i);
  // The grants and policies are skipped (with a notice) until the role exists.
  assert.match(
    policies,
    /if not exists \(select 1 from pg_roles where rolname = 'app_api'\) then/i
  );
  // One policy per API table, for the app_api role only.
  assert.match(
    policies,
    /create policy app_api_access on public\.%I for all to app_api using \(true\) with check \(true\)/i
  );
  for (const table of TABLES) {
    assert.ok(policies.includes(`'${table}'`), `app_api policy loop should include ${table}`);
  }
});

test('role changes go through the narrow account_roles view, never direct auth.users writes', () => {
  // auth.users is owned by Supabase Auth; the SQL editor cannot grant UPDATE on
  // it, so the API writes raw_app_meta_data through this updatable view.
  assert.match(
    schema,
    /create or replace view public\.account_roles as\s+select id, email::text as email, raw_app_meta_data from auth\.users/i
  );
  assert.match(schema, /revoke all on public\.account_roles from public, anon, authenticated/i);
  assert.match(accountsModule, /update public\.account_roles u/);
  assert.doesNotMatch(accountsModule, /update auth\.users/);
  assert.doesNotMatch(policies, /grant update \(raw_app_meta_data\) on auth\.users/i);
});

test('the admin directory reads auth.users through the postgres-owned account_directory view', () => {
  // app_api can never read auth.users directly: the auth schema belongs to
  // supabase_admin and postgres has no grant option to hand out USAGE, so a
  // table grant there is unreachable (42501 permission denied for schema auth,
  // which surfaced as a bogus 403 on /admin/users) - and auth.users has RLS
  // with no policy for app_api. The view is owned by postgres, which has both
  // USAGE on auth and BYPASSRLS.
  assert.match(
    schema,
    /create or replace view public\.account_directory as\s+select\s+u\.id,\s+u\.email::text as email,\s+coalesce\(nullif\(u\.raw_app_meta_data ->> 'role', ''\), 'customer'\) as role,\s+\(u\.email_confirmed_at is not null\) as email_confirmed,\s+u\.created_at,\s+u\.last_sign_in_at\s+from auth\.users u/i
  );
  assert.match(schema, /revoke all on public\.account_directory from public, anon, authenticated/i);
  // The directory never selects the credential columns.
  const viewStart = schema.indexOf('create or replace view public.account_directory');
  const viewDef = schema.slice(viewStart, schema.indexOf(';', viewStart));
  assert.doesNotMatch(viewDef, /encrypted_password|raw_app_meta_data\s*,/i);
  // policies.sql grants the view instead of the unreachable table.
  assert.doesNotMatch(policies, /grant select on auth\.users to app_api/i);
  assert.match(policies, /grant select on public\.account_directory to app_api/i);
  // accounts.js reads the view, never auth.users.
  assert.match(accountsModule, /from public\.account_directory u/);
  assert.doesNotMatch(accountsModule, /from auth\.users/);
});




