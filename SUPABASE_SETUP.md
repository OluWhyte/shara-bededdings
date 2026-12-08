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

Credentials live in `.env` (git-ignored): `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`.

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

## Reproducing / re-applying

The CLI is already linked to this project (`supabase/.temp/`, git-ignored).

```bash
cd /Users/mac/.cline/data/workspaces/chat/shara-bededdings

# Re-apply schema (idempotent — safe to run repeatedly)
SUPABASE_DB_PASSWORD="$(grep SUPABASE_DB_PASSWORD .env | cut -d= -f2)" \
  supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/schema.sql --yes

# Re-seed reference data (idempotent)
SUPABASE_DB_PASSWORD="$(grep SUPABASE_DB_PASSWORD .env | cut -d= -f2)" \
  supabase db query --remote=dlnnvvnotebhcnhsnqxh -f supabase/seed.sql --yes
```

Always pass `--remote=dlnnvvnotebhcnhsnqxh` explicitly so a command can never
land on the `reloved` project by accident.

## Verified live

| Check | Result |
|---|---|
| `GET /api/health` | `{"status":"ok"}` |
| `GET /api/categories` | 7 rows |
| `GET /api/size-guide?category=Sheet Sets` | 5 rows |
| `GET /api/material-info?material=Linen` | 1 row |
| `POST /api/admin/products` (multipart + image) | created, `image_url` set |
| `GET /api/products/:slug` | returns the product |
| Uploaded image public URL | `200`, `image/png` |
| `GET /api/admin/orders` | `[]` |

There is currently **one test product** (`test-egyptian-cotton-sheet-set`) in the
database so the storefront has something to render. Delete it before launch:

```sql
delete from public.products where slug = 'test-egyptian-cotton-sheet-set';
```

## Open items (not yet done)

- **RLS is not enabled on any table.** Any holder of the anon key can read *and
  write* via PostgREST. Enable RLS + policies before going public, and keep all
  admin writes on the service-role key (which `server.js` now does).
- **`/api/admin/*` has no authentication.** Anyone who finds the URL can delete
  products and change orders.
- Storage bucket is public — intended for product photos, but uploads still go
  through the service-role key, so no write policy is needed.
