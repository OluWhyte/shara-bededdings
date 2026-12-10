# Shara Beddings and Interiors

## 📁 Project Initialization Complete

The repository lives at `/Users/mac/Documents/Shara Beddings`. The path contains a
space, so quote it in shell commands:

```bash
cd "/Users/mac/Documents/Shara Beddings"
```

This is the only copy. `~/.cline/data/workspaces/chat/shara-bededdings` is a
symlink to it, kept so older scripts and open editor tabs still resolve; nothing
should be checked out or edited through that alias.

## 🏗️ Architecture Overview

```
Shara Beddings and Interiors
├── 📦 Custom Backend API (Node.js + Express)
├── 🗄️ Supabase Database (PostgreSQL)
├── 🌐 Frontend (Next.js on Vercel)
└── 🚀 Deployment (Vercel)
```

## 📁 Project Structure

```
/shara-bededdings/
├── .env.example          # Environment variables template (no secrets)
├── README.md             # This file
├── vercel.json           # Vercel routing: every path -> api/index.js
├── .vercelignore         # Keeps frontend/, supabase/ and .env* out of builds
├── package.json          # Root dependencies
├── server.js             # Custom Express API (JWT-scoped, no service key)
├── api/index.js          # Vercel entry point, re-exports the Express app
├── supabase/
│   ├── schema.sql        # Complete database schema
│   ├── seed.sql          # Reference data (categories, size guide, materials)
│   └── policies.sql      # Row Level Security policies for every table
└── frontend/
    ├── next.config.ts    # Next.js config
    ├── package.json      # Frontend dependencies
    └── src/pages/index.tsx  # Home page
```

## 🗄️ Supabase Database Schema

**Tables Created (10 tables):**

1. **profiles** - Extends `auth.users` with user data (name, phone, address, preferences)
2. **categories** - Product categories (Sheet Sets, Duvets, Pillows, Towels, etc.)
3. **products** - Main product catalog with bedding specifications (size, material, thread count, colors)
4. **product_images** - Product image gallery with primary/secondary flags
5. **cart_items** - Shopping cart (user-based and session-based)
6. **orders** - Order records with payment status, shipping addresses
7. **order_items** - Individual items within each order
8. **size_guide** - Size specifications by category and dimension
9. **material_info** - Care instructions by material type
10. **reviews** - Product reviews and testimonials

**Key Features:**
- RLS enforced on every table (see `supabase/policies.sql`)
- Category-based product filtering
- Size guide and material care data
- Review system with verified purchase tracking
- JSON columns for flexible options (selected_options)

## 🔐 Security Model

The API holds **no secrets and no privileged database key**. Each request builds
a Supabase client carrying the caller's own JWT, so PostgREST executes it as
that user and Row Level Security decides every row. Nothing bypasses RLS.

| Identity | Established by | Can do |
|---|---|---|
| `anon` | publishable key, no token | read the public catalogue only |
| user | `Authorization: Bearer <user JWT>` | own profile, own cart, own orders, own reviews |
| admin | same JWT with `app_metadata.role = "admin"` | write the catalogue, all orders, storage uploads |

- `SUPABASE_SERVICE_ROLE_KEY` is **not used anywhere** — not in `.env`, not in
  code. There is no key to leak that would bypass RLS.
- Admin rights come from a JWT claim signed by Supabase Auth, so a user cannot
  self-promote. To create an admin, see
  [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin).
- Public review reads use a denormalised `reviews.reviewer_name`, so the
  `profiles` table (names + phone numbers) is never exposed to anonymous
  visitors.
- Order totals are recomputed server-side from the products table; a client
  cannot post its own price.

## 🔧 Custom Backend API (server.js)

**24 API Endpoints.** 🔓 = public, 🔑 = signed-in user, 🛡️ = admin.

| Endpoint | Auth | Description |
|----------|------|-------------|
| `GET /api/health` | 🔓 | Health check |
| `GET /api/categories` | 🔓 | List product categories |
| `GET /api/products` | 🔓 | Active products; filters: `category` (slug or id), `search`, `featured`, `limit` |
| `GET /api/products/:slug` | 🔓 | Product detail with images |
| `GET /api/products/:productId/reviews` | 🔓 | Product reviews |
| `GET /api/size-guide` | 🔓 | Size specifications |
| `GET /api/material-info` | 🔓 | Care instructions by material |
| `GET /api/me` | 🔑 | Current user + role + profile |
| `PUT /api/me` | 🔑 | Update own `full_name` / `phone` |
| `GET /api/cart` | 🔑 | Own cart |
| `POST /api/cart` | 🔑 | Add item (merges per user + product) |
| `PATCH /api/cart/:item_id` | 🔑 | Set quantity |
| `DELETE /api/cart/:item_id` | 🔑 | Remove item |
| `POST /api/orders` | 🔑 | Create order (totals recomputed server-side) |
| `GET /api/orders` | 🔑 | Own order history |
| `GET /api/orders/:userId` | 🔑 | Own orders (admin: anyone's) |
| `POST /api/reviews` | 🔑 | Submit a review |

**Admin endpoints** (see `AdminPanel.md`):

| Endpoint | Description |
|----------|-------------|
| `GET /api/admin/products` | All products, including inactive |
| `POST /api/admin/products` | Create product, multipart, optional `image` → Storage |
| `PUT /api/admin/products/:id` | Partial update, optional new `image` |
| `DELETE /api/admin/products/:id` | Delete product |
| `GET /api/admin/orders` | All orders with items + product details |
| `PUT /api/admin/orders/:id/status` | Update `status` / `payment_status` |

> 🛡️ Every `/api/admin/*` route requires a Bearer token for an admin user
> (`401` without a token, `403` for non-admins). RLS enforces the same rule
> again at the database level.

**Core Functionality:**
- Product catalog with advanced filtering
- Shopping cart (persistent via Supabase)
- Complete order management with Stripe integration ready
- Review system
- Size guides and material care info

## 🌐 Frontend (Next.js)

`frontend/` is a Next.js 16 **Pages Router** app with TypeScript and Tailwind v4.

| File | Purpose |
|---|---|
| `src/pages/_app.tsx` | Shell: `<AuthProvider>`, `Nav`, global stylesheet |
| `src/pages/index.tsx` | Shop: hero, category chips, product grid (public API) |
| `src/pages/product/[slug].tsx` | Detail: gallery, attributes, stock, reviews, add-to-cart |
| `src/pages/cart.tsx` | Cart: quantity changes, remove, subtotal (requires login) |
| `src/pages/login.tsx` | Sign in / sign up via Supabase Auth |
| `src/lib/api.ts` | Typed `fetch` wrapper (`apiFetch`, `ApiError`, `formatPrice`) |
| `src/lib/supabase.ts` | Browser Supabase client (publishable key + auth only) |
| `src/lib/auth.tsx` | `useAuth()`: session, role, `signIn`/`signUp`/`signOut`, `authedFetch` |

Two things are deliberate:

- **The storefront never reads the database directly.** Every catalogue, cart and
  order call goes through the Express API with the user's access token, so one
  set of RLS rules covers both clients.
- **Photos are plain `<img>` tags**, not `next/image`, so the free Vercel
  image-optimizer quota is not spent on a fixed catalogue.

**Still to build:** checkout (`POST /api/orders`), order history, and an admin UI
for products.

## 🚀 Deployment on Vercel

The repo deploys as **two separate Vercel projects** that share one GitHub repo.
This is the normal layout for an API + Next.js pair and needs nothing beyond a
free account.

### Project 1 — the API (this repo root)

| Setting | Value |
|---|---|
| Framework Preset | **Other** (no build step) |
| Root Directory | `./` |
| Install Command | `npm install` (default) |
| Build Command | *(leave empty)* |
| Output Directory | *(leave empty)* |
| Node.js Version | 22.x (pinned via `engines` in `package.json`) |

How the routing works: `api/index.js` re-exports the Express app from
`server.js`, so the entire API is a single serverless function, and `vercel.json`
rewrites every incoming path to it. Express still sees the original URL
(`/api/products`), so the route table above is unchanged. Because `server.js`
only calls `app.listen()` under `require.main === module`, the same file runs
locally with `node server.js` and on Vercel with no conditional code.

`.vercelignore` keeps `frontend/`, `supabase/` and all `.env*` files out of the
build upload.

**Environment variables** (Settings → Environment Variables, all environments):

```
SUPABASE_URL=https://dlnnvvnotebhcnhsnqxh.supabase.co
SUPABASE_PUBLISHABLE_KEY=<publishable key>
NODE_ENV=production
```

Do **not** add a service-role key — nothing reads one, and adding it would
reintroduce the ability to bypass RLS. If you paste it, it will simply be
ignored; if a future change starts reading it, the whole security model is void.

**Region:** the Supabase project is in East US (Ohio). Vercel's default function
region `iad1` (Washington DC) is on the same coast (~15 ms/query), so no change
is needed. A more specific pick is `cle1` (Cleveland) if you want to shave a few
milliseconds.

### Project 2 — the storefront (`frontend/`)

| Setting | Value |
|---|---|
| Framework Preset | **Next.js** |
| Root Directory | `frontend` |
| Environment variables | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_CURRENCY` |

`NEXT_PUBLIC_API_URL` must be Project 1's domain (`https://<api>.vercel.app`, no
trailing slash). Without it the storefront falls back to
`http://localhost:3001` and every request fails in the browser.

CORS needs no configuration on either side: the API answers with
`Access-Control-Allow-Origin: *` and authentication uses a bearer token rather
than cookies, so no credentials are sent.

### Verifying a deploy

```bash
BASE=https://<your-api-project>.vercel.app
curl -s $BASE/api/health          # {"status":"ok",...}
curl -s $BASE/api/categories      # 7 rows - this proves it reached Supabase
curl -s -o /dev/null -w '%{http_code}\n' $BASE/api/cart              # 401
curl -s -o /dev/null -w '%{http_code}\n' $BASE/api/admin/products    # 401
```

If `/api/health` returns `500 FUNCTION_INVOCATION_FAILED`, the environment
variables are missing — `server.js` throws a message naming them at import time.

### What the free plans allow

Vercel **Hobby** (current published limits): 100 GB fast data transfer/month,
1M function invocations/month, 4 h of Fluid active CPU/month, **60 s max
function duration**, **4.5 MB max request/response body**, 100 deployments/day,
1 concurrent build, unlimited projects.

Supabase **Free**: 500 MB database, 1 GB file storage, 5 GB egress/month, 50k
MAU, **2 active projects**, and **the project pauses after 7 days with no
activity** (manual restore from the dashboard).

Is that enough for a real bedding shop?

- **Traffic: yes.** A catalogue site doing ~10k page views/month with 3 API
  calls each is ~30k invocations — 3% of the Hobby invocation allowance. The API
  is I/O-bound (waiting on Supabase), so it sips CPU.
- **Images: probably, if you compress.** 1 GB of storage holds ~200 raw phone
  photos (4–5 MB each) but ~5000 optimised WebP files at ~200 KB. Upload WebP
  at ≤1600 px wide and you will not think about this limit for a long time.
  This is also why the API's upload cap is 4 MB, not 5 MB — Vercel rejects any
  body over 4.5 MB *before* the function runs, so a 5 MB `PATCH` would fail with
  an opaque platform error instead of our JSON `400`.
- **The 4.5 MB cap is the one real design constraint.** It only affects admin
  image uploads. If you ever need bigger originals, upload directly from the
  browser to Supabase Storage with the admin's own JWT — the `storage.objects`
  policies already permit it — and send only the resulting URL to the API.
- **Two Supabase projects is the free cap**, and this account already has two
  (`shara-bededdings` and `reloved`). A third would require pausing one.
- **Cold starts** on Hobby are ~300–700 ms for the first request after idle,
  then ~10–40 ms warm. Fine for a storefront.
- **Commercial use:** Vercel's Fair Use Policy scopes Hobby to personal,
  non-commercial projects. A live shop that sells products is commercial, so the
  ToS-clean option is Pro ($20/month per seat). Hobby will happily serve the
  traffic — this is a licensing question, not a technical one, and it is your
  call. Building and testing on Hobby first is completely fine.
- **The pause risk matters more than any quota.** A store that gets no orders
  for a week has its Supabase project paused and starts returning errors. Either
  hit `/api/categories` from an uptime monitor every few hours (that endpoint
  does query the database, unlike `/api/health`), or move to Supabase Pro.

## 📦 Installation & Setup

### Backend
```bash
cd /shara-bededdings
npm install  # Installs express, pg, @supabase/supabase-js, etc.
node server.js  # Or: npm start
```

Open http://localhost:3001 and you get a JSON index of every route, grouped by
who may call it. There is no HTML page at the API root by design — the storefront
is a separate deployment, so `http://localhost:3001` is not meant to be browsed
for products; that is http://localhost:3002.

### Frontend
```bash
cd frontend
npm install
cp env.example .env.local   # then fill in the two Supabase values
npm run dev                 # http://localhost:3002
```

### Running both together (dev)

Start the API first, then the storefront. Ports are fixed in the scripts so the
two never collide, and so they do not fight with other projects on port 3000:

| Process | Command | URL |
|---|---|---|
| API | `npm run dev` (repo root) | http://localhost:3001 |
| Storefront | `npm run dev` (in `frontend/`) | http://localhost:3002 |

The API's port comes from `PORT` in the root `.env`. `frontend/.env.local` must
point at it:

```bash
NEXT_PUBLIC_API_URL=http://localhost:3001
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_CURRENCY=USD
```

Only `NEXT_PUBLIC_*` variables reach the browser, and all four are safe to expose:
the publishable key grants nothing beyond the `anon` role.

**Sample catalogue rows.** The storefront shows an empty state until products
exist. For local work you can load four placeholder products (all `sku` values
start with `DEV-`):

```bash
supabase db query --remote=<ref> -f supabase/seed-dev-products.sql
# remove them again:
supabase db query --remote=<ref> "delete from public.products where sku like 'DEV-%'"
```

**Signing up.** Email confirmation is currently **off** for this project
(`supabase/config.toml` declares `auth.email.enable_confirmations = false`, pushed
with `supabase config push`). That removes the confirmation round-trip *and* the
built-in sender's rate limit (a couple of messages per hour), which otherwise
returns `over_email_send_rate_limit` after a few test signups. Set it back to
`true` and push again before real customers arrive.

Two throwaway accounts exist for testing:

| Account | Role | Password |
|---|---|---|
| `dev.customer@shara-beddings.dev` | customer | `SharaDevTest123!` |
| `dev.admin@shara-beddings.dev` | admin | `SharaDevTest123!` |

They never receive mail, so they only work while confirmations are off. Remove
them with `delete from auth.users where email like 'dev.%@shara-beddings.dev'`
(profiles, carts and orders follow via `on delete cascade`).

### Scripts

| Script | What it does |
|---|---|
| `scripts/admin-check.sh <email> <password>` | Signs in the way the storefront does, reads the role out of the JWT, then calls the API with and without the token: public routes, `401` when signed out, `200`/`403` on `/api/admin/*`. Use it to prove a promotion worked. |
| `scripts/promote-admin.sh <email>` | Sets `app_metadata.role = "admin"` for an existing account (same effect as the dashboard) and confirms it stuck. Sign out and back in afterwards — the claim is baked into the token at sign-in. |
| `scripts/get-token.sh <email> <password>` | Prints just the access token, for curl. Tokens last an hour and carry the role from sign-in time, so re-run after a promotion. |

Both need the root `.env` (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`) and
`.env.migration` (`SUPABASE_DB_PASSWORD`).

### Supabase
1. Create a project at supabase.com (this app uses `shara-bededdings`, ref
   `dlnnvvnotebhcnhsnqxh`)
2. Apply, in order:
   - `supabase/schema.sql` — tables, indexes, triggers, storage bucket
   - `supabase/seed.sql` — 7 categories, size guide, material care
   - `supabase/policies.sql` — **RLS + policies; do not skip this**
3. Get the publishable key from Project Settings → API Keys
4. Promote your own account to admin (`app_metadata.role = "admin"`) — see
   [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin)

## 🎯 Features Ready for Shara Beddings

✅ Product catalog with size/color/material filtering  
✅ Shopping cart with persistent storage  
✅ Order management with payment tracking  
✅ Size guide calculator by category  
✅ Material care instructions database  
✅ Product review system  
✅ Category-based product organization  
✅ Full API for frontend consumption  
✅ Vercel-ready deployment configuration  
✅ Supabase database schema complete  

## 🛠️ Next Steps

1. **Checkout page** — collect shipping address and call `POST /api/orders`,
   then clear the cart. Do this together with the atomic-order work below.
2. **Admin UI** — the admin API is complete but only reachable by `curl`; see
   [AdminPanel.md](./AdminPanel.md).
3. **Order history** — `GET /api/orders` is implemented and unused by the UI yet.
4. **Integrate a payment provider** (Stripe or preferred).
5. **Replace the `DEV-` placeholder products** with real stock and photos.
6. **Launch and iterate** based on customer feedback.

## 📌 Remaining Known Issues

- Checkout is authenticated-only; there is no guest checkout path.
- `POST /api/orders` is not atomic (order insert + item insert are separate
  requests to PostgREST) and does not decrement stock. It also trusts the
  browser for tax and shipping amounts (prices are recomputed server-side).
- Image uploads through the API are capped at 4 MB by Vercel's request body
  limit; larger originals need a direct browser→Supabase Storage upload.
- The `product_images` gallery table is never populated; only
  `products.image_url` is written, so the detail page shows one photo plus
  whatever exists in that table.
- Catalogue pages render client-side (no SSR/ISR), so product pages are not
  independently indexable by search engines yet.

## 📞 Support

This project is structured as an API-first solution:
- Backend API handles all business logic
- Supabase manages database only
- Frontend consumes the API
- All components are modular and replaceable

Built with ❤️ for Shara Beddings and Interiors