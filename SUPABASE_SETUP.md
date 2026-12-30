# Supabase Setup — AffordableComfort

Status: **provisioned and verified on 2026-12-08**.

## Project

| Field | Value |
|---|---|
| Name | `shara-bededdings` |
| Project ref | `dlnnvvnotebhcnhsnqxh` |
| Org | Reloved (`vhpgxjeaxhwmbmusjdtu`) |
| Region | `us-east-2` (East US, Ohio) |
| API URL | https://dlnnvvnotebhcnhsnqxh.supabase.co |
| Dashboard | https://supabase.com/dashboard/project/dlnnvvnotebhcnhsnqxh |
| Storage bucket | `product-images` (public read) |

> This is a **separate project** from the existing `reloved` project
> (`vvbvsrjfbxwuypahsjwt`). That project was not read from or written to.

Credentials live in two files, both git-ignored:

| File | Contents | Loaded by |
|---|---|---|
| `.env` | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (no secrets — the publishable key is public by design) | `server.js` and the frontend |
| `.env.migration` | `SUPABASE_DB_PASSWORD` | the Supabase CLI only, for schema/policy changes |

There is deliberately **no `service_role` key anywhere**. See
[Security model](#security-model) below.

## What was applied

> Sections 1–14 are the history up to 2026-12-24. **Section 15 (2026-12-25)
> supersedes every trigger and stored procedure mentioned below**: they were
> removed from the database and now live in the API service (`db.js`,
> `orders.js`, `payment-ops.js`, `catalog.js`, `cart.js`, `accounts.js`,
> `reviews.js`, `order-rules.js`).

1. `supabase/schema.sql` — the 13 tables: `profiles`, `categories`, `products`,
   `product_sections`, `product_images`, `cart_items`, `orders`, `order_items`,
   `size_guide`, `material_info`, `reviews`, `landing_page_content`,
   `store_settings`.
2. Same file, "Idempotent upgrades" section:
   - `products.image_url` column (the admin API writes to it — it was missing).
   - `products.color_variants` JSONB column (default `[]`) for colour swatches tagged to product photos.
   - `set_updated_at()` trigger on `profiles`, `products`, `cart_items`, `orders`.
   - 7 indexes backing the API's filters, plus `idx_order_items_order`.
   - The `product-images` storage bucket (public).
3. `supabase/seed.sql` — 12 categories, 12 size-guide rows, 5 material care rows.
   Re-run it after a taxonomy change: it upserts the categories, re-files the
   products that sat in a retired one and only then deletes the retired rows.
4. `supabase/policies.sql` — **RLS on all 12 tables + `storage.objects`**, plus
   the `public.is_admin()` helper and a `reviews.reviewer_name` column so public
   review reads never touch `profiles`.
5. Added 2026-12-15 (both applied to the live project):
   - `order_items.product_id` made nullable (`ON DELETE SET NULL` requires it, so
     deleting an ordered product no longer fails).
   - Partial unique index `idx_cart_items_user_product` on
     `cart_items (user_id, product_id)`.
   - `order_delivery_fee()`, `order_totals()` and atomic `create_order()`
     (`security definer`) — the only write path into orders; direct `INSERT` on
     `orders`/`order_items` is revoked from `anon` and `authenticated`.
   - `reviews_enforce_server_fields` trigger: overwrites `reviewer_name` from the
     reviewer's profile and derives `verified_purchase` from delivered orders.
   - Function grants: `create_order`, `order_totals`, `order_delivery_fee`
     executable by `authenticated` only (not `anon`).
   - `landing_page_content` singleton table (seeded with the default landing
     copy) and its `updated_at` trigger. RLS gives `anon`/`authenticated`
     read-only access and only admins write; landing image uploads reuse the
     public `product-images` bucket.
6. Added 2026-12-16 (applied to the live project): `products.color_variants`
   (`jsonb not null default '[]'`) storing each product's available colours and
   the product photo URL tagged to each colour. It is covered by the existing
   `products` RLS policies (public read, admin-only write).
7. Homepage curation (applied to the live project):
   - `products.show_on_homepage` (`boolean not null default true`) so an admin
     can hide a product from the homepage while keeping it active in categories
     and on its product page.
   - `product_sections (product_id, section, sort_order, created_at)` mapping
     table for the curated **Best of Sale**, **New & Trending** and **Shop the
     Look** carousels. `section` is constrained to `best_of_sale`,
     `new_trending` or `shop_the_look`; deleting a product cascades its rows.
   - RLS: public reads only placements for active products; admins can read and
     write every placement. `policies.sql` must be re-run after `schema.sql`.
   - Existing live catalogue was backfilled into the three curated sections so
     the homepage did not go blank during the rollout; admins can edit those
     placements from `/admin/products`.
8. Per-product currency (applied to the live project on 2026-12-15):
   - `products.currency` (`text not null default 'NGN'`, check `NGN`/`USD`) so
     admins can choose Naira or US Dollars for each product. Existing products
     become `NGN`.
   - `orders.currency` (`text not null default 'NGN'`, check `NGN`/`USD`) so an
     order keeps the currency it was charged in. `create_order()` copies the
     currency from the products and rejects a cart that mixes currencies.
   - Re-apply with
     `supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/schema.sql --yes`
     if you rebuild the project from scratch (the SQL is idempotent).
9. Delivery fee settings (re-run `schema.sql` then `policies.sql` to apply):
   - `orders.shipping` / `orders.shipping_address` are renamed to `delivery_fee`
     / `delivery_address`; each order snapshots the fee charged at checkout.
   - `store_settings` singleton (`id = 1`) stores `ngn_delivery_fee`,
     `ngn_free_delivery_threshold`, `usd_delivery_fee` and
     `usd_free_delivery_threshold` (a null threshold means free delivery is
     never triggered). Public reads; admins write through `/admin/delivery`.
   - `order_delivery_fee(p_subtotal, p_currency)` and
     `order_totals(p_subtotal, p_currency)` read those settings, and
     `create_order()` stores the resulting fee on the order.
10. Profile names (applied to the live project): `profiles.first_name` and
    `profiles.last_name` (`text not null default ''`) store signup names
    separately; `profiles.full_name` is a generated stored column combining
    them. Existing rows were backfilled by splitting the old `full_name`, and
    `handle_new_user` reads `user_metadata.first_name` / `last_name` (falling
    back to legacy `full_name`). Re-run `schema.sql` to apply.
11. Saved delivery address (applied to the live project):
    `profiles.address jsonb` stores the customer's default delivery address
    using the same keys as `orders.delivery_address` (`line1`, `line2`, `city`,
    `region`, `postal_code`, `country`). The account page saves it through
    `PUT /api/me`; checkout pre-fills it and keeps the fields editable, with a
    checked-by-default option to save checkout edits back to the address book.
    Existing owner-only `profiles` RLS policies cover the new column; re-run
    `schema.sql` to apply.
12. Rebrand to AffordableComfort (applied to the live project on 2026-12-18): the
    public name moved from "Shara Beddings & Interiors" to AffordableComfort on
    `affordablecomfort.ng`. All 26 `products.brand` values (`Shara` →
    `AffordableComfort`) and the editable `landing_page_content` alt text were
    rewritten, and the two `*_image_alt` column defaults were updated.
    `schema.sql` carries the same idempotent statements, so a rebuild ends up
    with the new brand too. Logo assets were intentionally left untouched until
    the new artwork arrives.
13. Admin user directory (applied to the live project on 2026-12-18, section 15 of
    `policies.sql`): `public.admin_list_users(p_search text, p_user_id uuid)`
    returns the `auth.users` columns the panel needs (email, role from
    `raw_app_meta_data`, confirmation, timestamps) joined to the matching
    profile, order count and last order date; `public.admin_set_user_role(
    p_user_id uuid, p_role text)` writes `app_metadata.role`. Both are
    `security definer` with `set search_path = public`, call `public.is_admin()`
    themselves (refusing self-demotion with `P0001`), and are revoked from
    `public`/`anon` with execute granted only to `authenticated`. This is how
    the API reads `auth.users` without a service-role key (superseded on
    2026-12-25: both functions were dropped and the API now reads the
    `public.account_directory` view — see section 15). The matching UI is
    `/admin/users`.
14. Online payment — Paystack hosted checkout. **Moved to the API on
    2026-12-25** (see section 15). The columns it added (`orders.payment_*`,
    `paid_at`, `stock_reserved` and the GIN index on `payment_references`) are
    still in `schema.sql`; the SQL functions that used them (`begin_payment`,
    `record_payment_checkout`, `mark_order_paid`, `mark_payment_failed`,
    `expire_unpaid_orders`, `restore_stock_on_cancel`) are gone and now live in
    `payment-ops.js` / `orders.js`.
15. Order line snapshots (applied 2026-12-30): see section 16.

## 15. Service-owned operations (2026-12-25)

Everything that used to be a trigger or a stored procedure is now one function
in the API that runs inside a single Postgres transaction. The database keeps
only tables, constraints, indexes and RLS policies.

Removed from the database (`schema.sql` / `policies.sql` drop them, idempotently):

- triggers `trg_orders_restore_stock`, `trg_reviews_server_fields`,
  `trg_profiles_updated_at`, `trg_products_updated_at`,
  `trg_cart_items_updated_at`, `trg_orders_updated_at`,
  `trg_landing_page_content_updated_at`, `trg_store_settings_updated_at`,
  `on_auth_user_created`;
- functions `restore_stock_on_cancel`, `reviews_enforce_server_fields`,
  `set_updated_at`, `handle_new_user`, `create_order`, `order_totals`,
  `order_delivery_fee`, `begin_payment`, `record_payment_checkout`,
  `mark_order_paid`, `mark_payment_failed`, `expire_unpaid_orders`,
  `admin_list_users`, `admin_set_user_role`;
- the `payment_service` login (`supabase/payment_role.sql` is deleted; the role
  is set `NOLOGIN`, stripped, and dropped when the executing role may).

What replaced them, in the repository root:

| Was (database) | Is now (API service) |
|---|---|
| `create_order()` | `orders.createOrder()` — locks products, validates, prices with `order-rules.js`, inserts the order + items, decrements stock, clears the cart |
| `trg_orders_restore_stock` / `restore_stock_on_cancel()` | `orders.setOrderStatus()` cancels + restocks in one transaction; `orders.expireUnpaidOrders()` does the same for the sweep |
| `expire_unpaid_orders()` | `orders.expireUnpaidOrders(minutes)` (clamped to ≥ 60) |
| `begin_payment()` | `paymentOps.beginPayment()` |
| `record_payment_checkout()` | `paymentOps.recordPaymentCheckout()` |
| `mark_order_paid()` | `paymentOps.settleOrderPaid()` |
| `mark_payment_failed()` | `paymentOps.settleOrderFailed()` |
| `order_totals()` / `order_delivery_fee()` | `order-rules.js` (`orderTotals`, `deliveryFee`) — pure, unit-tested |
| `trg_reviews_server_fields` | `reviews.createReview()` derives `verified_purchase` + `reviewer_name`; direct writes to `reviews` are revoked |
| `on_auth_user_created` / `handle_new_user()` | `accounts.ensureProfile()` on the user's first authenticated call (`insert … on conflict do nothing`) |
| `set_updated_at()` triggers | `updated_at = now()` written by every UPDATE in the service modules |
| `admin_list_users()` / `admin_set_user_role()` | `accounts.listUsers()` (reads `public.account_directory`) and `accounts.setUserRole()` (updates `public.account_roles`) |

New database objects:

- Role `app_api` (`supabase/api_role.sql`) — the API's own login.
- `policies.sql` section 15 — `app_api` grants (`select/insert/update/delete` on
  the public tables, `select` on `public.account_directory`, `select, update` on
  `public.account_roles`, execute on `is_admin()`) plus one `app_api_access`
  RLS policy per table. Guarded by
  `if not exists (select 1 from pg_roles where rolname = 'app_api')`, so the
  file still applies before `api_role.sql` has been run.
- View `public.account_roles` (`schema.sql`) — `select id, email, raw_app_meta_data
  from auth.users`, revoked from `public`/`anon`/`authenticated`. It exists
  because `auth.users` is owned by Supabase Auth and the SQL editor's `postgres`
  role holds SELECT-with-grant-option there but not UPDATE, so it cannot hand
  `app_api` an UPDATE grant; the view is owned by `postgres`, and PostgreSQL
  checks the base table against the view owner. Role changes write through it.
- View `public.account_directory` (`schema.sql`) — the read side of `auth.users`
  for the admin user list: `id`, `email`, `role` (from `raw_app_meta_data`,
  defaulting to `customer`), `email_confirmed`, `created_at`,
  `last_sign_in_at`; revoked from `public`/`anon`/`authenticated`, `select`
  granted to `app_api` only. **`app_api` can never read `auth.users` directly**:
  PostgreSQL checks `USAGE` on the schema before any table privilege, the `auth`
  schema belongs to `supabase_admin` and `postgres` holds no grant option on it,
  so `grant usage on schema auth` is a silent no-op ("no privileges were
  granted") and a `grant select on auth.users` is unreachable — a direct read
  fails with `42501 permission denied for schema auth`. RLS on `auth.users` (no
  policy for `app_api`) would block it too. The view runs with the owner's
  privileges (`postgres` has USAGE on `auth` and `BYPASSRLS`), the same pattern
  as `account_roles`. Without it `GET /api/admin/users` answered a bogus
  `403 Administrator privileges required` (found live on 2026-12-26).
- `reviews`: `insert, update, delete` revoked from `anon`/`authenticated`. The
  old trigger enforced the server-derived fields for direct PostgREST writes;
  with no triggers left, direct writes are closed instead.

### Cutover (applied 2026-12-25)

Applied to `shara-bededdings` on 2026-12-25 with the Supabase and Vercel CLIs, in
this order: `api_role.sql` with a random 32-character password (kept out of git)
→ `DATABASE_URL` added to the API project (`reloved/shara-beddings-api`,
Production, type Secret) → the new API build deployed
(`https://api.affordablecomfort.ng`) → `schema.sql` + `policies.sql` applied 26
seconds later, together in one transaction. The verification queries below were
then run against the live database (`0` triggers, `is_admin` the only function,
`13` `app_api_access` policies, `rolbypassrls=false`, `payment_service` NOLOGIN),
the `app_api` write path was probed inside a rolled-back transaction, and the API
answered `/api/health`, `/api/categories`, `/api/products` with `200` and
`/api/orders` with `401`. The storefront (`https://affordablecomfort.ng`) was
redeployed from `frontend/` afterwards. `PAYSTACK_SECRET_KEY` is still absent
from the API project's environment — see "Open items".

The old build called the SQL functions; the new build needs the new grants. So
there is a short window — seconds to a minute — where the deployed build and
the database disagree:

1. Run `supabase/api_role.sql` with a real password (additive: the old build is
   unaffected), then set `DATABASE_URL` on the API project and in `.env`.
2. Deploy the new API build, then **immediately** run `supabase/schema.sql` and
   `supabase/policies.sql` (both drop the old triggers/functions and apply the
   `app_api` grants). Until the SQL has run, the new build logs
   `permission denied` for its tables; the reverse order would break the old
   build's RPC calls. Either way the storefront's read-only catalogue (direct
   PostgREST with the publishable key) keeps working throughout.
3. Verify:

```sql
-- 0 triggers, 1 function (is_admin)
select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname in ('public','auth');
select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public';

-- app_api: its tables yes, RLS bypass no, account_directory read yes, account_roles write yes
select has_table_privilege('app_api', 'public.orders', 'select');             -- true
select rolbypassrls from pg_roles where rolname = 'app_api';                 -- false
select has_table_privilege('app_api', 'public.account_directory', 'select'); -- true
select has_table_privilege('app_api', 'public.account_roles', 'update');     -- true
select has_table_privilege('anon', 'public.account_directory', 'select');    -- false
select has_table_privilege('anon', 'public.account_roles', 'select');        -- false
-- Do NOT check auth.users directly: `has_table_privilege` and any
-- `select ... from auth.users` fail for app_api with
-- "42501 permission denied for schema auth" (and `grant usage on schema auth`
-- is a silent no-op for postgres). The views above are the access path.

-- the old settlement role can no longer log in
select rolcanlogin from pg_roles where rolname = 'payment_service';           -- false (or no row)
```

4. Dry-run option: open a transaction, run the three SQL files, run the checks
   above, then `rollback`. That is how this change was verified against
   `shara-bededdings` before committing any of it.

## 16. Order line snapshots (2026-12-30)

Deleting a product must never blank an order. `public.order_items` now keeps
what the product was when it was bought, the same model Shopify's line items
use (title, variant, sku, vendor and image are stored on the line "at time of
order creation"):

- columns `product_name`, `product_slug`, `product_sku`, `product_brand`,
  `product_size`, `product_color`, `product_image_url`, next to the `price` that
  was already snapshotted;
- `orders.createOrder()` fills them from the product row it already locks `for
  update` at checkout — an order shows what was sold, not today's catalogue.
  `product_image_url` is resolved like the product page resolves its main photo
  (`orders.linePhotoUrl`): the swatch photo of the chosen colour
  (`selected_options.color`), else the hero, else the first `product_images` row
  (primary first, then `sort_order`), else any colour photo — one URL, because a
  line renders one thumbnail and the gallery stays with the catalogue. The
  fallbacks cover a product added with gallery/swatch photos and no hero, since
  `products.image_url` is optional on create;
- `orders.attachOrderItems()` falls back to them when `product_id` is null (the
  product was deleted), returning a product-shaped object with `id: null` and
  `deleted: true` instead of `null`. Order history, the admin order list and the
  admin user detail all read through it, so the customer still sees the name,
  photo and price they paid, labelled "no longer sold";
- `DELETE /api/admin/products/:id` removes only the Storage objects no order
  points at. `catalog.deleteProduct()` returns `orderedLines` and
  `orderPhotoUrls` (the distinct `order_items.product_image_url` values, read
  before `on delete set null` clears the reference); the route subtracts those
  from the product's files, so the photo a line shows survives while the hero and
  unused gallery photos of an ordered product are still cleaned up.

`schema.sql` adds the columns with `add column if not exists` and backfills
existing lines from the product row while it still exists (it only touches rows
whose `product_name` is null, so re-running is a no-op). Re-run `schema.sql` to
apply. No RLS change was needed: the columns live on `order_items`, whose
policies are unchanged. The snapshot is deliberately *not* refreshed when a
product is renamed — history keeps the values as sold.

### 16.1 The full detail snapshot (`order_items.product_snapshot`, 2026-12-30)

Those columns only covered the handful of fields a line needs to be *named*.
An admin can fill in far more on a product — specs, description, care, colour
swatches, a category — so the line also keeps the whole public product page,
frozen at checkout, in one `jsonb` column:

- `product_snapshot jsonb` on `order_items`, built by
  `orders.lineProductSnapshot(product, imageUrl)`: `name`, `slug`, `sku`,
  `brand`, `category`, `short_description`, `description`, `material`, `size`,
  `color`, `pattern`, `care_instructions`, `image_url`, `thread_count`, `price`,
  `compare_at_price`, `currency` and `color_variants` (`[{ name, hex, image_url }]`,
  duplicates and nameless swatches dropped, mirroring the storefront's
  `normalizeColorVariants`).
- **Only what was filled in is stored.** Every field the admin left blank is
  absent from the object rather than `null`, so a snapshot of a product with a
  name and a photo is just those two keys. Nothing the storefront hides is
  included: no `stock_quantity`, no `is_active` / `is_featured` /
  `show_on_homepage`, no `low_stock_threshold`, no reviews. `price` here is the
  catalogue price the customer was shown; the amount charged is still
  `order_items.price`.
- `createOrder()` already locks the product row; it now joins `categories` for
  the category name the product page displays (`for update of p`, so the lock is
  still on the product alone) and writes the snapshot in the same insert. The
  insert adds the column only once it exists (`orders.lineSnapshotColumnReady()`
  probes `information_schema.columns` once per process and logs a warning naming
  this file if it is missing), so checkout keeps working in the gap between
  deploying the code and applying the schema, and starts recording snapshots on
  the next restart after `schema.sql` is run.
- `attachOrderItems()` returns the column on every item (`oi.*`) and, when the
  product row is gone, builds the `products` object in JS
  (`orders.historicProduct`): the line's columns, overridden by
  `product_snapshot`, then `id: null`, `price` (the charged amount) and
  `deleted: true`. The read SQL therefore never names the new column, so order
  history, the admin order list and the admin user detail all keep rendering
  while the column is still pending.
- The order pages read the snapshot first (`frontend/src/lib/orderLine.ts`:
  `lineName`, `linePhoto`, `lineDetails`, `lineDetailSummary`), falling back to
  the live `products` row only for lines written before the column existed. The
  admin order list shows the detail list next to the quantity, the customer's
  order history shows it under the price, and editing or deleting the product
  later cannot change either.

`schema.sql` adds the column with `add column if not exists` and backfills
existing lines with the same shape built in SQL (`nullif(btrim(...), '')` for the
text fields so blanks drop out, `jsonb_strip_nulls` for the nulls, the swatch
array only when it is a non-empty array). The backfill only touches rows whose
`product_snapshot` is null and whose `product_id` still resolves, so re-running
is a no-op and lines for already-deleted products simply keep their columns.

## Security model

**The API owns every operation; the database is data definitions only.** There
are no triggers and no stored procedures left. Each operation (creating an
order, reserving and restoring stock, the payment state machine, the
abandoned-checkout sweep, profile creation, review badges, `updated_at`
timestamps) is a function in the API that runs inside one Postgres transaction
(`db.js` + `orders.js`, `payment-ops.js`, `catalog.js`, `cart.js`,
`accounts.js`, `reviews.js`), so it either completes in full or changes nothing.

The API connects to Postgres as its own login role, **`app_api`**
(`supabase/api_role.sql`), over `DATABASE_URL`. `app_api` is not a table owner
and cannot bypass RLS: `policies.sql` section 15 grants it the API tables,
`select` on `public.account_directory`, `select`/`update` on the narrow
updatable view `public.account_roles` (id, email, raw_app_meta_data) and one
`app_api_access` policy per table. The publishable key the storefront holds still only reaches
the `anon` and `authenticated` policies below.

`DATABASE_URL` is therefore a **server-side secret with the API's authority** —
never in `frontend/`, never `NEXT_PUBLIC_`, never logged. There is still no
`service_role` key anywhere.

| Identity | How it is established | What RLS allows |
|---|---|---|
| `anon` | publishable key only, no token | read `categories`, active `products`, their `product_images`, `size_guide`, `material_info`, `reviews`. **No writes. No carts, orders or profiles.** |
| `authenticated` (user) | `Authorization: Bearer <user JWT>` | the above, plus own `profiles` row, own `cart_items`, read own `orders` + `order_items`. Cannot touch the catalogue, another user's rows, or write `orders`/`order_items`/`reviews` (revoked). |
| `admin` | same JWT whose `app_metadata.role = "admin"` | full write on the catalogue, all orders, all profiles, storage uploads |
| `app_api` | `DATABASE_URL` (server-side only) | the API's own operations: every public table, read `account_directory`, update `account_roles` |

`public.is_admin()` reads the **signed JWT claim**, not a table:

```sql
select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
```

That is deliberate. A `SECURITY DEFINER` lookup on `profiles` would both recurse
(policies on `profiles` selecting `profiles`) and constitute an RLS bypass. The
claim is signed by Supabase Auth, so a user cannot forge or self-assign it.

### Creating an admin

The role lives in `app_metadata`, which only Supabase Auth can write — a user
cannot promote themselves through the API.

Fastest path for a local account (needs it for the *first* admin, since promoting
from inside the panel requires an admin already):

```bash
./scripts/promote-admin.sh you@example.com
./scripts/admin-check.sh you@example.com '<password>'
```

After that, an existing admin can promote or demote anyone at **`/admin/users`**
in the panel — **View details → Role → Update role** — which calls
`PUT /api/admin/users/:id/role`. An admin cannot change their own role, so the
last admin cannot be removed. Promotion through the panel needs no shell access
and no SQL.

Dashboard (equivalent): **Authentication → Users → [user] → Edit → App Metadata**

```json
{ "role": "admin" }
```

Or over SQL, for bootstrapping:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
where email = 'you@example.com';
```

The user must sign in again before the new claim appears in their JWT.

### Profiles are created by the API on first sign-in

`public.profiles` extends `auth.users`, and `cart_items.user_id` and
`reviews.user_id` reference `profiles` — not `auth.users`. Without a profile row
every cart insert fails with `cart_items_user_id_fkey`.

There is no `on_auth_user_created` trigger any more (section 15): Supabase Auth
writes `auth.users` directly and the API cannot hook that, so
`accounts.ensureProfile()` inserts the row on the user's first authenticated API
call (`insert … on conflict do nothing` — a no-op for every existing account).
`schema.sql` keeps the one-time backfill for accounts that predate it.

### Email confirmation and OTP emails

`supabase/config.toml` declares:

- `auth.email.enable_confirmations = true`
- `auth.email.otp_length = 6` (must match `AUTH_OTP_LENGTH` in
  `frontend/src/lib/auth.tsx`)

Site URL / redirect URLs are intentionally not managed by `config.toml` because
the app does not handle email-link callbacks; `config push` leaves the live
project's URL configuration untouched. Set **Authentication → URL Configuration
→ Site URL** to `https://affordablecomfort.ng` in the dashboard so auth emails
carry the branded domain; nothing in the code depends on it because `verifyOtp`
uses whatever origin the page is served from (so the old `*.vercel.app` hosts
keep working during the DNS move).

Signup and password recovery are **OTP-only**:

- `/signup` → `/verify-email` calls
  `verifyOtp({ email, token, type: 'email' })`, then redirects to the `next`
  destination captured from `/login` (`/cart`, `/checkout`, `/account`; default
  `/account`). Admin accounts go to `/admin/dashboard`.
- `/forgot-password` → `/reset-password` calls
  `verifyOtp({ email, token, type: 'recovery' })`, then
  `updateUser({ password })`.
- Codes are 6 digits and resend has a 60-second cooldown
  (`AUTH_OTP_LENGTH` / `AUTH_RESEND_COOLDOWN_SECONDS`).

Apply the config with:

```bash
supabase config diff --remote=dlnnvvnotebhcnhsnqxh   # preview changes
supabase config push --remote=dlnnvvnotebhcnhsnqxh --yes
```

The live project should report `enable_confirmations = true` and
`otp_length = 6` after the push; `supabase config diff` should then be clean
(only the masked `auth.email.smtp.pass` note remains).

**Live delivery status: configured on 2026-12-18.** The production project sends
auth mail through **Resend SMTP** and the OTP templates are installed:

- SMTP: `smtp.resend.com:465`, user `resend`, sender
  `AffordableComfort <info@affordablecomfort.ng>` (Resend domain
  `affordablecomfort.ng` verified, DKIM/SPF/DMARC records in place). The API key
  lives only in Supabase Auth settings — never in this repo.
- `auth.site_url = https://affordablecomfort.ng`, redirect allow-list
  `https://affordablecomfort.ng/**`, `https://www.affordablecomfort.ng/**`,
  `http://localhost:3000/**`.
- Templates pushed with `supabase config push` (works as soon as custom SMTP is
  active; the built-in sender rejects template pushes with
  `entitlement_required`), subjects `Verify your AffordableComfort email` /
  `Reset your AffordableComfort password`, bodies from
  `supabase/templates/confirmation.html` / `recovery.html`. Both render
  `{{ .Token }}` only — never `{{ .ConfirmationURL }}` — so the email contains
  the 6-digit code the pages expect.

To re-apply or change templates, edit the files in `supabase/templates/`, then
re-run the `config diff` / `config push` pair above. If the dashboard is used
instead (Authentication → Emails → *Confirm signup* / *Reset password*), keep the
bodies identical to the files. After any change, test signup, resend and password
reset end to end with a real inbox.

## Reproducing / re-applying

The CLI is already linked to this project (`supabase/.temp/`, git-ignored).

```bash
cd "/Users/mac/Documents/Shara Beddings"
export SUPABASE_DB_PASSWORD="$(grep '^SUPABASE_DB_PASSWORD=' .env.migration | cut -d= -f2)"

# Session-pooler URL for postgres (the direct db.<ref> host is IPv6-only and is
# refused from most networks). Always pass the target explicitly so a command
# can never land on the `reloved` project by accident.
POOL="postgresql://postgres.dlnnvvnotebhcnhsnqxh:$(node -e 'console.log(encodeURIComponent(process.env.SUPABASE_DB_PASSWORD))')@aws-1-us-east-2.pooler.supabase.com:5432/postgres"

# `supabase db query` sends its input as ONE prepared statement, so a
# multi-statement file fails with "cannot insert multiple commands into a
# prepared statement". Wrapping the file in a single DO ... EXECUTE makes it one
# statement - and one implicit transaction, so the file stays all-or-nothing.
wrap() { { echo 'do $wrap$ begin execute $script$'; cat "$1"; echo '$script$; end $wrap$;'; } > /tmp/wrapped.sql; }

# All four are idempotent - safe to run repeatedly, in this order
for f in schema.sql seed.sql api_role.sql policies.sql; do
  wrap "supabase/$f"
  supabase db query --remote="$POOL" --yes -f /tmp/wrapped.sql
done
```

`--remote=<project-ref>` asks the management API for the connection string; with
a plain `supabase login` token that answers `unexpected status 403`, which is why
the pooler URL is passed as `--remote=<url>` instead. Read-only checks take the
same form: `supabase db query --remote="$POOL" --read-only --yes "<select …>"`.

`supabase/api_role.sql` creates the API's own login role `app_api`. Do not run
it as-is: put a long random password in place of `CHANGE-ME-STRONG-PASSWORD`
first, then build `DATABASE_URL` from it (see README, "One-time database
setup"). Re-running the file is safe and resets the password. To confirm the
role's privileges (run after `policies.sql`, which grants them):

```sql
select has_table_privilege('app_api', 'public.orders', 'select');          -- true
select has_table_privilege('app_api', 'public.account_directory', 'select'); -- true
select has_table_privilege('app_api', 'public.account_roles', 'update');   -- true
select rolbypassrls from pg_roles where rolname = 'app_api';               -- false
select has_table_privilege('anon', 'public.account_roles', 'select');      -- false
select has_table_privilege('anon', 'public.orders', 'select');             -- false
-- auth.users is deliberately NOT in this list: app_api cannot reach the auth
-- schema (see section 15, "Account directory view"), so both admin user
-- operations go through the two postgres-owned views.
```

The old `payment_service` role is retired: `policies.sql` sets it `NOLOGIN`,
strips it and (when the executing role may) drops it; `supabase/payment_role.sql`
no longer exists.

## Verified live

Verified on 2026-12-08 against the running API, plus direct PostgREST calls that
skip the API entirely to confirm RLS holds on its own.

| Check | Result |
|---|---|
| `GET /api/categories` | 12 rows |
| `GET /api/size-guide?category=Bedsheets` | 5 rows |
| `GET /api/material-info?material=Linen` | 1 row |
| `GET /api/products` with no token | active products only |
| Inactive product via anon | hidden |
| Inactive product via admin | visible |
| `GET /api/cart` with no token | `401` |
| `GET /api/admin/products` with no token | `401` |
| `GET /api/admin/products` as customer | `403` |
| `POST /api/admin/products` as customer | `403` |
| `POST /api/admin/products` as admin (multipart + image) | `201`, `image_url` set, object readable |
| Direct `PATCH /rest/v1/products` as customer | `[]` — RLS blocked |
| Direct `DELETE /rest/v1/products` as customer | `[]` — RLS blocked |
| Direct `GET /rest/v1/orders` as anon | `[]` |
| Direct `GET /rest/v1/profiles` as anon | `[]` |
| Direct `GET /rest/v1/profiles` as admin | all rows |
| `POST /api/cart` twice for same product | one row, quantities merged |
| Admin reads a customer's cart | `0` rows |
| `POST /api/orders` with `price: 0.01` in the body | server recomputed the real subtotal |
| Direct `PATCH /rest/v1/orders` as owner | `[]` — status changes are admin-only |
| `PUT /api/admin/orders/:id/status` as admin | `200` |
| `PUT /api/admin/products/:id` with `{price}` only | other fields preserved |
| Signup with `user_metadata.first_name` + `last_name` | profile row created by `on_auth_user_created` |
| `POST /api/cart` as a fresh signup | `201` (previously `500`, no profile row) |
| `PATCH /api/cart/:id` to `9999` with 24 in stock | `409 Only 24 ... left in stock` |
| `PATCH`/`DELETE /api/cart/:id` on another user's item | `404`, row untouched |
| `scripts/admin-check.sh` as customer / as admin | `403` / `200` on `/api/admin/*` |

The last four rows were re-checked on 2026-12-09 after the profile trigger and the
cart stock cap were added.

Earlier rounds deleted all their test users, products, orders, reviews and
uploaded objects afterwards. The only accounts now are the three
`dev.*@shara-beddings.dev` throwaways described in the README, and the catalogue
holds just the four `DEV-` placeholder products from
`supabase/seed-dev-products.sql`.

## Resolved on 2026-12-15

- `POST /api/orders` is now atomic: `public.create_order()` prices every line
  from `products`, locks each product row (`FOR UPDATE`), validates and
  decrements `stock_quantity`, writes the order and its items and clears the
  cart in one transaction. Direct inserts into `orders`/`order_items` are
  revoked, so a signed-in user can no longer forge status/payment/totals via
  PostgREST.
- Stock is decremented when an order is placed.
- `product_images` is populated: the hero `image` is mirrored as the primary
  row and `images` files are appended as gallery rows; photos can be removed via
  the admin API/UI.
- Reviews can no longer self-assign `verified_purchase` (trigger derives it
  from delivered orders).

## Resolved on 2026-12-24

> **Superseded by section 15 (2026-12-25):** the SQL functions and triggers
> described here (`begin_payment`, `mark_order_paid`, `mark_payment_failed`,
> `record_payment_checkout`, `expire_unpaid_orders`, `trg_orders_restore_stock`)
> were moved into the API service and removed from the database. The behaviour
> below is unchanged — it now lives in `payment-ops.js` / `orders.js`.

Applied to `shara-bededdings` (`schema.sql` then `policies.sql`, multi-statement
through `pg`):

- **Double charge via parallel checkouts.** `begin_payment()` returns
  `in_progress` for a checkout minted in the last 30 minutes, and the live
  checkout (`payment_reference` / `payment_started_at` / `payment_checkout_url`)
  is handed back instead of a second payable reference.
  `POST /api/orders/:id/pay` settles it if Paystack says paid, restarts it if the
  gateway says it died, and resumes the same page otherwise.
- **Stock never released.** `orders.stock_reserved` plus the trigger
  `trg_orders_restore_stock` → `restore_stock_on_cancel()` restock exactly once
  on cancel; `expire_unpaid_orders(int)` cancels abandoned checkouts (window
  `ORDER_PAYMENT_WINDOW_MINUTES`, floor 60) and the trigger restocks them.
- **Silent payment mismatches.** A gateway-confirmed payment that does not match
  the order total is recorded with `mark_payment_failed()` as a `'failed'`
  attempt whose `payment_gateway_response` is the mismatch note
  (`payments.js: mismatchNote`) instead of vanishing; the verify route answers
  `rejected: true`.
- Checked live against the remote database inside a rolled-back transaction:
  `create_order` (stock 60 → 58, `stock_reserved = true`) → `begin_payment` twice
  (second returns `in_progress`, same reference) → `record_payment_checkout`
  (`ok` / `invalid_url` for a non-Paystack URL / `not_current` for a stale
  reference, then `begin_payment` hands the stored page back) →
  `mark_order_paid` with a wrong amount (`amount_mismatch`, expected 7900) →
  `mark_payment_failed` records the note and clears the live pointers → retry
  mints a new reference while the *first* reference still settles the order
  (`paid`, `processing`, `paid_at` set, `begin_payment` now `already_paid`) →
  cancel restocks once, and un-cancel + cancel again changes nothing →
  `expire_unpaid_orders(120)` cancels an order aged 3 h and restores its stock,
  `expire_unpaid_orders(1)` clamps to `minutes: 60` and leaves a fresh order
  `pending` → a legacy `stock_reserved = false` order never restocks. `anon` has
  no EXECUTE on any of these; `payment_service` reaches only `mark_order_paid`
  and `mark_payment_failed`.

## Open items (not yet done)

- **Guest checkout is not supported.** `cart_items` and `orders` require a
  signed-in user.
- **Online payment (Paystack) is wired up and `PAYSTACK_SECRET_KEY` is set** on
  the API project (Production, `Secret`). The operations and API routes are in
  place (`paymentOps.beginPayment`, `recordPaymentCheckout`, `settleOrderPaid`,
  `settleOrderFailed`, `orders.expireUnpaidOrders`, `/api/orders/:id/pay`,
  `/api/payments/verify`, `/api/payments/webhook`). The API project's Production
  environment holds `DATABASE_URL`, `PAYSTACK_SECRET_KEY`, `CRON_SECRET`,
  `NODE_ENV`, `NEXT_PUBLIC_APP_URL`, `SUPABASE_PUBLISHABLE_KEY` and
  `SUPABASE_URL`. What is still outstanding is outside the code: the Paystack
  dashboard must have the webhook
  (`https://api.affordablecomfort.ng/api/payments/webhook`) and the callback
  (`https://affordablecomfort.ng/orders`) registered **in Live mode** — dashboard
  settings are per mode, so Test and Live each need their own — and one real
  purchase has to be run end to end. Without the key the API answers
  `503 PAYMENTS_NOT_CONFIGURED` and no order can be paid (there is no
  WhatsApp/offline fallback).
- **The scheduled abandonment sweep runs once a day, not every 15 minutes.**
  `vercel.json` schedules `GET /api/cron/expire-orders` at `0 3 * * *` (UTC, ≈04:00
  Lagos) because the Vercel project is on the Hobby plan, which rejects
  sub-daily cron expressions at deploy time ("Hobby accounts are limited to daily
  cron jobs"). `CRON_SECRET` is set on the API project (Production, `Secret`), so
  Vercel Cron's `Authorization: Bearer` header is accepted and every other caller
  gets `401`. On Pro, change the schedule to `*/15 * * * *` and redeploy — nothing
  else changes. The lazy sweep on `POST /api/orders` / `POST /api/orders/:id/pay`
  stays either way, so checkout is never blocked by a stale reservation.
- **No order/shipping notification emails yet** — auth mail goes out through
  Resend SMTP, but order/shipping notifications are not wired up.
