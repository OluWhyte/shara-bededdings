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
   - 7 indexes backing the API's filters.
   - The `product-images` storage bucket (public).
3. `supabase/seed.sql` — 7 categories, 12 size-guide rows, 5 material care rows.
4. `supabase/policies.sql` — **RLS on all 10 tables + `storage.objects`**, plus
   the `public.is_admin()` helper and a `reviews.reviewer_name` column so public
   review reads never touch `profiles`.

## Security model

The API never holds a privileged database credential. Every request builds a
Supabase client carrying **the caller's own JWT**, so PostgREST runs it as that
user and RLS decides every row. There is no code path that bypasses RLS.

| Identity | How it is established | What RLS allows |
|---|---|---|
| `anon` | publishable key only, no token | read `categories`, active `products`, their `product_images`, `size_guide`, `material_info`, `reviews`. **No writes. No carts, orders or profiles.** |
| `authenticated` (user) | `Authorization: Bearer <user JWT>` | the above, plus own `profiles` row, own `cart_items`, own `orders` + `order_items`, insert own `reviews`. Cannot touch the catalogue or another user's rows. |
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

Dashboard (preferred): **Authentication → Users → [user] → Edit → App Metadata**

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

## Reproducing / re-applying

The CLI is already linked to this project (`supabase/.temp/`, git-ignored).

```bash
cd /Users/mac/.cline/data/workspaces/chat/shara-bededdings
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

All test users, products, orders, reviews and uploaded objects were deleted
afterwards. The catalogue is empty and waiting for real inventory.

## Open items (not yet done)

- **Guest checkout is not supported.** `cart_items` and `orders` require a
  signed-in user, so checkout needs Supabase Auth on the frontend first.
- **`POST /api/orders` is not atomic.** PostgREST has no multi-statement
  transaction here: if the `order_items` insert fails the `orders` row remains.
  Move order creation into a Postgres function (`security invoker`) to fix.
- **Stock is not decremented** when an order is placed.
- `product_images` gallery is never populated by the API; only
  `products.image_url` is written.
