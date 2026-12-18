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
3. `supabase/seed.sql` — 7 categories, 12 size-guide rows, 5 material care rows.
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
    the API reads `auth.users` without a service-role key. The matching UI is
    `/admin/users`.

## Security model

The API never holds a privileged database credential. Every request builds a
Supabase client carrying **the caller's own JWT**, so PostgREST runs it as that
user and RLS decides every row. The deliberate exceptions are the
`security definer` functions:

- `public.create_order()` is the single write path into `orders` and
  `order_items` now that direct `INSERT` on both tables is revoked. It takes
  the customer from `auth.uid()` (never from an argument), ignores any
  client-supplied totals/status/payment_status, and only `authenticated` may
  execute it.
- `public.admin_list_users()` and `public.admin_set_user_role()` are the only
  way the API reaches `auth.users` (email, role claim, sign-in timestamps).
  Both check `public.is_admin()` inside the function, are executable only by
  `authenticated`, and refuse to demote the caller's own admin role.

| Identity | How it is established | What RLS allows |
|---|---|---|
| `anon` | publishable key only, no token | read `categories`, active `products`, their `product_images`, `size_guide`, `material_info`, `reviews`. **No writes. No carts, orders or profiles.** |
| `authenticated` (user) | `Authorization: Bearer <user JWT>` | the above, plus own `profiles` row, own `cart_items`, read own `orders` + `order_items`, insert own `reviews`, and execute `create_order()` to place an order. Cannot touch the catalogue or another user's rows. |
| `admin` | same JWT whose `app_metadata.role = "admin"` | full write on the catalogue, all orders, all profiles, storage uploads |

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

### Profiles are created by a trigger

`public.profiles` extends `auth.users`, and `cart_items.user_id` and
`reviews.user_id` reference `profiles` — not `auth.users`. Without the
`on_auth_user_created` trigger every cart insert fails with
`cart_items_user_id_fkey` because a newly signed-up customer has no profile row.
`schema.sql` now installs `public.handle_new_user()` (SECURITY DEFINER) plus a
backfill for accounts that predate it.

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

# All three are idempotent - safe to run repeatedly, in this order
supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/schema.sql   --yes
supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/seed.sql     --yes
supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/policies.sql --yes
```

Always pass `--remote=dlnnvvnotebhcnhsnqxh` explicitly so a command can never
land on the `reloved` project by accident.

## Verified live

Verified on 2026-12-08 against the running API, plus direct PostgREST calls that
skip the API entirely to confirm RLS holds on its own.

| Check | Result |
|---|---|
| `GET /api/categories` | 7 rows |
| `GET /api/size-guide?category=Sheet Sets` | 5 rows |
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

## Open items (not yet done)

- **Guest checkout is not supported.** `cart_items` and `orders` require a
  signed-in user.
- **No payment provider is integrated.** Orders start with
  `payment_status = 'pending'`; the admin updates it from `/admin/dashboard`.
- **No order/shipping notification emails yet** — auth mail goes out through
  Resend SMTP, but order/shipping notifications are not wired up.
