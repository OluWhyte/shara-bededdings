# Shara Beddings and Interiors

## 📦 Project Overview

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
├── test/                 # Unit tests (npm test): API helpers + SQL invariants
├── scripts/              # admin-check.sh, get-token.sh, promote-admin.sh
├── supabase/
│   ├── schema.sql        # Tables, triggers, indexes, order RPCs, storage bucket
│   ├── seed.sql          # Reference data (categories, size guide, materials)
│   ├── seed-dev-products.sql # Placeholder DEV- products for local work
│   └── policies.sql      # RLS policies, revokes, function grants
└── frontend/
    ├── next.config.ts    # Next.js config
    ├── package.json      # Frontend dependencies
    └── src/
        ├── components/   # Nav, ProductCard
        ├── lib/          # api.ts, auth.tsx, supabase.ts
        └── pages/        # index, product/[slug], cart, checkout, orders,
                          # admin, login, size-guide, care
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
- Category-based product filtering and search
- Size guide and material care data
- Review system whose "verified purchase" badge is derived from delivered orders
- Atomic order creation via `public.create_order()`: pricing, stock check and
  decrement, order/item writes and cart clear in one transaction
- JSON columns for flexible options (selected_options)

## 🔐 Security Model

The API holds **no secrets and no privileged database key**. Each request builds
a Supabase client carrying the caller's own JWT, so PostgREST executes it as
that user and Row Level Security decides every row. There is exactly one
deliberate exception: the `public.create_order()` SQL function is
`security definer`, because it is the only write path into `orders` and
`order_items` now that direct `INSERT` on both tables is revoked. It takes the
customer from `auth.uid()` (never an argument), ignores any client-supplied
totals/status/payment_status, and only `authenticated` may execute it.

| Identity | Established by | Can do |
|---|---|---|
| `anon` | publishable key, no token | read the public catalogue only |
| user | `Authorization: Bearer <user JWT>` | own profile, own cart, own orders (via `create_order`), own reviews |
| admin | same JWT with `app_metadata.role = "admin"` | write the catalogue, all orders, storage uploads |

- `SUPABASE_SERVICE_ROLE_KEY` is **not used anywhere** — not in `.env`, not in
  code. There is no key to leak that would bypass RLS.
- Admin rights come from a JWT claim signed by Supabase Auth, so a user cannot
  self-promote. To create an admin, see
  [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin).
- Public review reads use a denormalised `reviews.reviewer_name`, so the
  `profiles` table (names + phone numbers) is never exposed to anonymous
  visitors. A trigger also overwrites `reviewer_name` and `verified_purchase` on
  every review write, so a customer cannot award themselves the badge.
- Orders cannot be forged: `INSERT` on `orders`/`order_items` is revoked from
  `anon` and `authenticated`, and `create_order()` prices every line from the
  `products` table, applies the database's own shipping/tax rules, locks and
  decrements stock, and clears the cart in one transaction. Tax and shipping are
  never read from the request body.

## 🔧 Custom Backend API (server.js)

**25 API Endpoints.** 🔓 = public, 🔑 = signed-in user, 🛡️ = admin.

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
| `GET /api/cart/totals` | 🔑 | Shipping/tax quote for the cart (same rules `create_order` uses) |
| `POST /api/cart` | 🔑 | Add item (merges per user + product) |
| `PATCH /api/cart/:item_id` | 🔑 | Set quantity |
| `DELETE /api/cart/:item_id` | 🔑 | Remove item |
| `POST /api/orders` | 🔑 | Create order atomically via `create_order` (server prices, stock, totals) |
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
| `DELETE /api/admin/products/:id/images/:imageId` | Remove a gallery photo (row + Storage object) |

`POST`/`PUT /api/admin/products` accept multipart uploads: `image` (one hero
photo, ≤ 4 MB, becomes `products.image_url`) and `images` (up to six gallery
photos). Both are written to `product_images`, so the gallery table is populated
and the product page shows the full set.

> 🛡️ Every `/api/admin/*` route requires a Bearer token for an admin user
> (`401` without a token, `403` for non-admins). RLS enforces the same rule
> again at the database level.

**Core Functionality:**
- Product catalog with category filtering and search
- Shopping cart (persistent via Supabase)
- Atomic checkout with stock decrement and order history
- Payment status tracking (no payment provider wired yet — orders start as
  `pending`, admin updates them)
- Review system with server-derived verified-purchase badge
- Size guides and material care info

## 🌐 Frontend (Next.js)

`frontend/` is a Next.js 16 **Pages Router** app with TypeScript and Tailwind v4.

| File | Purpose |
|---|---|
| `src/pages/_app.tsx` | Shell: `<AuthProvider>`, `Nav`, global stylesheet, footer links |
| `src/pages/index.tsx` | Shop: hero, search, category chips, product grid (public API) |
| `src/pages/product/[slug].tsx` | Detail: gallery, attributes, stock, reviews + review form, add-to-cart |
| `src/pages/cart.tsx` | Cart: quantity changes, remove, server totals, link to checkout |
| `src/pages/checkout.tsx` | Delivery form → `POST /api/orders` → redirect to order history |
| `src/pages/orders.tsx` | Order history with status, line items, totals and address |
| `src/pages/admin/login.tsx` | Dedicated admin sign-in (`/admin/login`); rejects non-admin accounts |
| `src/pages/admin/dashboard.tsx` | Admin overview (`/admin/dashboard`): stats, recent orders, low stock, quick actions |
| `src/pages/admin/products.tsx` | Admin products (`/admin/products`): product CRUD + gallery upload/delete |
| `src/pages/admin/orders.tsx` | Admin orders (`/admin/orders`): order + payment status updates |
| `src/components/admin/AdminLayout.tsx` | Admin shell: separate admin header (dark) + side navigation; guards `/admin/*` |
| `src/pages/size-guide.tsx` | Size guide tables by category (`GET /api/size-guide`) |
| `src/pages/care.tsx` | Material care cards (`GET /api/material-info`) |
| `src/pages/login.tsx` | Sign in / sign up via Supabase Auth |
| `src/lib/api.ts` | Typed `fetch` wrapper (`apiFetch`, `ApiError`, `formatPrice`, cart update event) |
| `src/lib/supabase.ts` | Browser Supabase client (publishable key + auth only) |
| `src/lib/auth.tsx` | `useAuth()`: session, role, `signIn`/`signUp`/`signOut`, `authedFetch` |

Two things are deliberate:

- **The storefront never reads the database directly.** Every catalogue, cart and
  order call goes through the Express API with the user's access token, so one
  set of RLS rules covers both clients.
- **Photos are plain `<img>` tags**, not `next/image`, so the free Vercel
  image-optimizer quota is not spent on a fixed catalogue.

Pages set their own `<title>`/`<meta description>` via `next/head`, but data is
still fetched client-side (no SSR/ISR), so product pages are not independently
indexable by search engines yet.

**Still to build:** payment provider integration (Stripe or similar), SSR/ISR for
SEO, and email notifications.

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
cd "/Users/mac/Documents/Shara Beddings"
npm install  # express, @supabase/supabase-js, multer, etc.
npm test     # unit tests: API helpers + SQL invariants (no network needed)
node server.js  # Or: npm start
```

Open http://localhost:3001 and you get a JSON index of every route, grouped by
who may call it. There is no HTML page at the API root by design — the storefront
is a separate deployment, so `http://localhost:3001` is not meant to be browsed
for products; the shop itself is on http://localhost:3000 (see below).

### Frontend
```bash
cd frontend
npm install
cp env.example .env.local   # then fill in the two Supabase values
npm run dev                 # http://localhost:3000 (next free port if 3000 is taken)
```

### Running both together (dev)

From the repo root, one command starts both:

```bash
npm run dev
```

| Process | Command | URL |
|---|---|---|
| API | `npm run dev` (root launcher) or `npm run dev:api` | http://localhost:3001 |
| Storefront | `npm run dev` (root launcher) or `npm run dev` in `frontend/` | http://localhost:3000 |

`npm run dev` at the root is a small launcher (`scripts/dev.js`) that runs
`node server.js` and `next dev` side by side and stops both on Ctrl+C. The
storefront uses Next's default port **3000** and automatically moves to the next
free port if something else is already on 3000 — the port is not pinned. To pick
a port yourself:

```bash
npm run dev -- -p 4000        # storefront on 4000
WEB_PORT=4000 npm run dev     # same, via environment variable
API_PORT=3100 npm run dev     # API on 3100 (storefront gets the matching URL)
```

The API port comes from `API_PORT`, else `PORT` in the root `.env` (3001). The
launcher passes the matching `NEXT_PUBLIC_API_URL` to the storefront, so moving
the API does not require editing `frontend/.env.local`. If an API from this
project is already listening on that port (for example started separately with
`npm run dev:api`), the launcher reuses it instead of failing.

Running the two in separate terminals works the same way; in that case
`frontend/.env.local` must point at the API:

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

Three throwaway accounts exist for testing:

| Account | Role | Password |
|---|---|---|
| `dev.customer@shara-beddings.dev` | customer | `SharaDevTest123!` |
| `dev.shopper@shara-beddings.dev` | customer | `SharaDevTest123!` |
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

All three need the root `.env` (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`) and
`.env.migration` (`SUPABASE_DB_PASSWORD`).

### Supabase
1. Create a project at supabase.com (this app uses `shara-bededdings`, ref
   `dlnnvvnotebhcnhsnqxh`)
2. Apply, in order:
   - `supabase/schema.sql` — tables, indexes, triggers, storage bucket, plus
     `order_shipping`/`order_totals`/`create_order`, the review trigger and the
     nullable `order_items.product_id`
   - `supabase/seed.sql` — 7 categories, size guide, material care
   - `supabase/policies.sql` — **RLS, revokes and function grants; do not skip this**
3. Get the publishable key from Project Settings → API Keys
4. Promote your own account to admin (`app_metadata.role = "admin"`) — see
   [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin)

## 🎯 Features Ready for Shara Beddings

✅ Product catalog with category filtering and search  
✅ Shopping cart with persistent storage and server-side totals  
✅ Atomic checkout with stock checks and decrement  
✅ Order history for customers, order management for admins (`/admin/dashboard`)  
✅ Admin UI for products, gallery photos and order statuses  
✅ Size guide and material care pages  
✅ Product reviews with server-derived verified-purchase badge  
✅ Category-based product organization  
✅ Full API for frontend consumption  
✅ Unit tests for API helpers and SQL invariants (`npm test`)  
✅ Vercel-ready deployment configuration  
✅ Supabase database schema complete  

## 🛠️ Next Steps

1. **Integrate a payment provider** (Stripe Checkout + webhook updating
   `payment_status`, or a local provider). Orders currently start as `pending`.
2. **Replace the `DEV-` placeholder products** with real stock and photos via
   `/admin/dashboard`, then remove the `dev.*` test accounts and turn email
   confirmation back on (`supabase/config.toml`).
3. **Deploy both projects to Vercel** (API root + `frontend/`) with
   `NEXT_PUBLIC_API_URL` pointing at the API domain.
4. **Add email notifications** (order confirmation, shipped) — needs SMTP or a
   provider.
5. **Launch and iterate** based on customer feedback.

## 📌 Remaining Known Issues

- No payment provider is integrated yet. Orders are recorded with
  `payment_status = 'pending'` and the shop updates them from `/admin/dashboard`.
- Checkout is authenticated-only; there is no guest checkout path.
- Catalogue and product pages render client-side (no SSR/ISR), so product pages
  are not independently indexable by search engines yet. Titles/meta are set per
  page.
- Image uploads through the API are capped at 4 MB by Vercel's request body
  limit; larger originals need a direct browser→Supabase Storage upload.
- The Supabase Free project pauses after 7 days without activity; hit
  `/api/categories` from an uptime monitor or move to Pro.
- `supabase/config.toml` keeps email confirmation off for the dev project; turn
  it on before real customers sign up.

## 📞 Support

This project is structured as an API-first solution:
- Backend API handles all business logic
- Supabase manages database only
- Frontend consumes the API
- All components are modular and replaceable

Built with ❤️ for Shara Beddings and Interiors