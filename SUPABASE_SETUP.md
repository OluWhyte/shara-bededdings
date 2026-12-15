# Supabase Setup — Shara Beddings and Interiors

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

1. `supabase/schema.sql` — the 10 tables: `profiles`, `categories`, `products`,
   `product_images`, `cart_items`, `orders`, `order_items`, `size_guide`,
   `material_info`, `reviews`.
2. Same file, "Idempotent upgrades" section:
   - `products.image_url` column (the admin API writes to it — it was missing).
   - `set_updated_at()` trigger on `profiles`, `products`, `cart_items`, `orders`.
   - 7 indexes backing the API's filters, plus `idx_order_items_order`.
   - The `product-images` storage bucket (public).
3. `supabase/seed.sql` — 7 categories, 12 size-guide rows, 5 material care rows.
4. `supabase/policies.sql` — **RLS on all 10 tables + `storage.objects`**, plus
   the `public.is_admin()` helper and a `reviews.reviewer_name` column so public
   review reads never touch `profiles`.
5. Added 2026-12-15 (both applied to the live project):
   - `order_items.product_id` made nullable (`ON DELETE SET NULL` requires it, so
     deleting an ordered product no longer fails).
   - Partial unique index `idx_cart_items_user_product` on
     `cart_items (user_id, product_id)`.
   - `order_shipping()`, `order_totals()` and atomic `create_order()`
     (`security definer`) — the only write path into orders; direct `INSERT` on
     `orders`/`order_items` is revoked from `anon` and `authenticated`.
   - `reviews_enforce_server_fields` trigger: overwrites `reviewer_name` from the
     reviewer's profile and derives `verified_purchase` from delivered orders.
   - Function grants: `create_order`, `order_totals`, `order_shipping` executable
     by `authenticated` only (not `anon`).

## Security model

The API never holds a privileged database credential. Every request builds a
Supabase client carrying **the caller's own JWT**, so PostgREST runs it as that
user and RLS decides every row. The one deliberate exception is
`public.create_order()` (`security definer`): it is the single write path into
`orders` and `order_items` now that direct `INSERT` on both tables is revoked.
It takes the customer from `auth.uid()` (never from an argument), ignores any
client-supplied totals/status/payment_status, and only `authenticated` may
execute it.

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

Fastest path for a local account:

```bash
./scripts/promote-admin.sh you@example.com
./scripts/admin-check.sh you@example.com '<password>'
```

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

### Email confirmation

`supabase/config.toml` declares `auth.email.enable_confirmations = false` and is
applied with:

```bash
supabase config diff --remote=dlnnvvnotebhcnhsnqxh   # preview, one line changes
supabase config push --remote=dlnnvvnotebhcnhsnqxh --yes
```

Leave it off while testing: with it on, each signup sends mail through Supabase's
built-in sender, which is throttled to a couple of messages per hour and then
answers `over_email_send_rate_limit`. Set it back to `true` before launch, or
configure custom SMTP (Authentication → Emails) and keep it on.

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
| Signup with `user_metadata.full_name` | profile row created by `on_auth_user_created` |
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
- **No email notifications** (confirmation/shipped) — needs custom SMTP.
- **Email confirmation is off** for this dev project (`supabase/config.toml`);
  set `enable_confirmations = true` and push again before real customers sign up.
