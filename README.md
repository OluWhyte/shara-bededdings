# AffordableComfort

Storefront: https://affordablecomfort.ng · API: https://api.affordablecomfort.ng

## Project Overview

The repository lives at `/Users/mac/Documents/Shara Beddings`. The path contains a
space, so quote it in shell commands:

```bash
cd "/Users/mac/Documents/Shara Beddings"
```

This is the only copy. `~/.cline/data/workspaces/chat/shara-bededdings` is a
symlink to it, kept so older scripts and open editor tabs still resolve; nothing
should be checked out or edited through that alias.

## Architecture Overview

```
AffordableComfort (affordablecomfort.ng)
├── Custom Backend API (Node.js + Express)
├── Supabase Database (PostgreSQL)
├── Frontend (Next.js on Vercel)
└── Deployment (Vercel)
```

## Project Structure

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

## Supabase Database Schema

**Tables Created (13 tables):**

1. **profiles** - Extends `auth.users` with user data (name, phone and saved default delivery address as `address` JSONB)
2. **categories** - Product categories (Sheet Sets, Duvets, Pillows, Towels, etc.)
3. **products** - Main product catalog with bedding specifications (size, material, thread count, colors) and colour swatches tagged to photos
4. **product_sections** - Curated homepage placements (`best_of_sale`, `new_trending`, `shop_the_look`)
5. **product_images** - Product image gallery with primary/secondary flags
6. **cart_items** - Shopping cart (user-based and session-based)
7. **orders** - Order records with payment status, delivery address and the delivery fee charged
8. **order_items** - Individual items within each order
9. **size_guide** - Size specifications by category and dimension
10. **material_info** - Care instructions by material type
11. **reviews** - Product reviews and testimonials
12. **landing_page_content** - Storefront landing page copy and media
13. **store_settings** - Singleton delivery fee and free-delivery threshold per currency (`NGN`/`USD`), editable at `/admin/delivery`

**Key Features:**
- RLS enforced on every table (see `supabase/policies.sql`)
- Category-based product filtering and search
- Size guide and material care data
- Review system whose "verified purchase" badge is derived from delivered orders
- Atomic order creation via `public.create_order()`: pricing, stock check and
  decrement, order/item writes and cart clear in one transaction
- Admin user directory via two `SECURITY DEFINER` helpers,
  `public.admin_list_users()` and `public.admin_set_user_role()`, both gated by
  `public.is_admin()` — the API never holds a service-role key, so this is the
  only way it reads `auth.users`
- JSON columns for flexible options (selected_options, colour variants)

## Security Model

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
  `products` table, applies the database's own delivery/tax rules, locks and
  decrements stock, and clears the cart in one transaction. Tax and the delivery
  fee are never read from the request body, and each order keeps the fee that
  applied when it was placed.

## Custom Backend API (server.js)

**32 API Endpoints.** The Access column shows `public`, `signed-in` or `admin`.

| Endpoint | Auth | Description |
|----------|------|-------------|
| `GET /api/health` | `public` | Health check |
| `GET /api/categories` | `public` | List product categories |
| `GET /api/products` | `public` | Paginated catalogue; filters: `category` (slug/id, repeatable), `section`, `search`, `min_price`, `max_price`, `material`, `size`, `color`, `pattern`, `brand`, `in_stock`, `on_sale`, `show_on_homepage`, `featured`, `sort`, `page`, `limit` |
| `GET /api/products/:slug` | `public` | Product detail with images |
| `GET /api/products/:productId/reviews` | `public` | Product reviews |
| `GET /api/size-guide` | `public` | Size specifications |
| `GET /api/material-info` | `public` | Care instructions by material |
| `GET /api/landing-content` | `public` | Editable landing page copy and media |
| `GET /api/delivery-settings` | `public` | Current per-currency delivery fee and free-delivery threshold |
| `GET /api/me` | `signed-in` | Current user + role + profile |
| `PUT /api/me` | `signed-in` | Update own `first_name` / `last_name` / `phone` |
| `GET /api/cart` | `signed-in` | Own cart |
| `GET /api/cart/totals` | `signed-in` | Delivery/tax quote for the cart (same rules `create_order` uses) |
| `POST /api/cart` | `signed-in` | Add item (merges per user + product) |
| `PATCH /api/cart/:item_id` | `signed-in` | Set quantity |
| `DELETE /api/cart/:item_id` | `signed-in` | Remove item |
| `POST /api/orders` | `signed-in` | Create order atomically via `create_order` (server prices, stock, totals) |
| `GET /api/orders` | `signed-in` | Own order history |
| `GET /api/orders/:userId` | `signed-in` | Own orders (admin: anyone's) |
| `GET /api/products/:productId/review-eligibility` | `signed-in` | `{ can_review, has_open_order }` for the product page's review form |
| `POST /api/reviews` | `signed-in` | Submit a review (requires a delivered order for that product) |

`GET /api/products` returns `{ items, total, page, page_size, total_pages, facets }`.
`facets` lists the available filter values plus the price range, stock count and
sale count for the current category/search scope. `sort` accepts `newest`,
`price-asc`, `price-desc` or `name`; `limit` defaults to 12 and is capped at 100.
The `/products` and `/category/[slug]` storefront pages share one explorer and
keep these filters in the URL, so links are shareable and filters carry across
category navigation.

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
| `GET /api/admin/landing-content` | Landing page copy/media for the admin editor |
| `PUT /api/admin/landing-content` | Partial update of landing copy + hero/banner/video images |
| `GET /api/admin/delivery-settings` | Delivery fee and free-delivery threshold per currency |
| `PUT /api/admin/delivery-settings` | Partial update of delivery settings (blank threshold clears free delivery) |
| `GET /api/admin/users` | All accounts (email, role, verification, sign-in, order count); optional `?search=` over email, name and phone |
| `GET /api/admin/users/:id` | One account with profile, orders (items + products) and reviews |
| `PUT /api/admin/users/:id` | Edit another account's profile (name, phone, saved address) |
| `PUT /api/admin/users/:id/role` | Promote to `admin` or demote to `customer`; self-demotion refused |

`POST`/`PUT /api/admin/products` accept multipart uploads: `image` (one hero
photo, ≤ 4 MB, becomes `products.image_url`) and `images` (up to six gallery
photos). Both are written to `product_images`, so the gallery table is populated
and the product page shows the full set. Products also accept a `color_variants`
JSON field: up to eight `{ name, hex, image_url }` swatches, optionally tagged to
the hero, a gallery row or a photo uploaded in the same request. The storefront
shows the swatches on product cards (including the landing page) and swaps the
displayed photo when a shopper clicks a colour.

> `admin` Every `/api/admin/*` route requires a Bearer token for an admin user
> (`401` without a token, `403` for non-admins). RLS enforces the same rule
> again at the database level.

**Core Functionality:**
- Product catalog with category filtering and search
- Product colour palettes: clicking a swatch swaps the card/detail photo to its tagged image
- Shopping cart (persistent via Supabase)
- Atomic checkout with stock decrement and order history
- Payment status tracking (no payment provider wired yet — orders start as
  `pending`, admin updates them)
- Purchase-gated reviews with a server-derived verified-purchase badge: the review form only appears for customers whose order for the item has been delivered, and `POST /api/reviews` rejects anyone else with `403`
- Size guides and material care info
- Admin-editable landing page (hero video/image + copy, banner, headings, video CTA)
- Admin-editable delivery fee and optional free-delivery threshold per currency (`/admin/delivery`)

## Frontend (Next.js)

`frontend/` is a Next.js 16 **Pages Router** app with TypeScript and Tailwind v4.

| File | Purpose |
|---|---|
| `src/pages/_app.tsx` | Shell: `<AuthProvider>`, landing content provider, editable hero, `Nav`, shared footer, WhatsApp CTA |
| `src/pages/index.tsx` | Shop: search, category chips, editable banner/video/headings, product grid (public API) |
| `src/pages/product/[slug].tsx` | Detail: gallery, attributes (only the ones filled in), colour swatches, stock, reviews, add-to-cart, and a review form that appears after a delivered order |
| `src/components/ProductCard.tsx` | Product card with clickable colour swatches that swap the displayed photo |
| `src/components/BrandLogo.tsx` | Shared brand logo image used in the Nav, footer and admin chrome |
| `src/components/Footer.tsx` | Storefront footer: shop/help links, address, call and WhatsApp links |
| `src/lib/store.ts` | Shared storefront location and call/WhatsApp contact config |
| `src/components/ProductColorSwatches.tsx` | Shared colour palette buttons for cards and product detail |
| `src/lib/productColors.ts` | Colour-variant normalisation and name→swatch fallback colours |
| `src/pages/cart.tsx` | Cart: quantity changes, remove, server totals, link to checkout |
| `src/pages/checkout.tsx` | Delivery form pre-filled from the saved address (still editable) → `POST /api/orders` → redirect to order history |
| `src/pages/orders.tsx` | Order history with status, line items, totals and address |
| `src/pages/admin/login.tsx` | Dedicated admin sign-in (`/admin/login`); rejects non-admin accounts |
| `src/pages/admin/dashboard.tsx` | Admin overview (`/admin/dashboard`): stats, recent orders, low stock, quick actions |
| `src/pages/admin/products.tsx` | Admin products (`/admin/products`): product CRUD. The form shows only the card/homepage essentials (name, category, short description, price, stock, photo, visibility); size, colour, material, care, full description, slug, brand, SKU, gallery photos, colour swatches and homepage carousels are folded into a collapsed "More details for the product page" section and are all optional |
| `src/pages/admin/orders.tsx` | Admin orders (`/admin/orders`): order + payment status updates |
| `src/pages/admin/users.tsx` | Admin users (`/admin/users`): searchable account list, per-user profile editor, order/review history and role promote/demote |
| `src/pages/admin/landing.tsx` | Admin landing editor (`/admin/landing`): hero, banner, headings, video CTA + image uploads |
| `src/pages/admin/delivery.tsx` | Admin delivery settings (`/admin/delivery`): fee and free-delivery threshold per currency |
| `src/components/admin/AdminLayout.tsx` | Admin shell: separate admin header (dark) + side navigation; guards `/admin/*` |
| `src/pages/size-guide.tsx` | Size guide tables by category (`GET /api/size-guide`) |
| `src/pages/care.tsx` | Material care cards (`GET /api/material-info`) |
| `src/pages/login.tsx` | Customer sign-in (`/login`); preserves `?next=/cart` etc. through the auth flow |
| `src/pages/signup.tsx` | Customer sign-up (`/signup`); emails a 6-digit verification code |
| `src/pages/verify-email.tsx` | OTP verification (`/verify-email`); redirects to `next` (`/account` by default) |
| `src/pages/forgot-password.tsx` | Request a password-reset code (`/forgot-password`) |
| `src/pages/reset-password.tsx` | Verify the reset code and set a new password (`/reset-password`) |
| `src/components/auth/AuthLayout.tsx` | Shared frame for sign-in, sign-up, verification and password pages |
| `src/components/auth/OtpInput.tsx` | 6-digit one-time-code input with paste/autofill support |
| `src/lib/authRedirect.ts` | `safeNextPath()` (open-redirect guard), `authUrl()` query builders and `welcomeDestination()` for the post-sign-up landing |
| `src/lib/pendingCart.ts` | Parks the product a signed-out shopper tapped (`sessionStorage`) so it is added to their cart as soon as a session starts |
| `src/lib/useResendCooldown.ts` | Countdown hook for the 60-second OTP resend cooldown |
| `src/pages/account.tsx` | My account: welcome panel for new accounts, update profile form, cart and order links, sign out |
| `src/styles/globals.css` | Tailwind v4 design tokens: neutral/feedback palettes, brand palette, shapes |
| `src/lib/api.ts` | Typed `fetch` wrapper (`apiFetch`, `ApiError`, `formatPrice`, cart update event) |
| `src/lib/supabase.ts` | Browser Supabase client (publishable key + auth only) |
| `src/lib/auth.tsx` | `useAuth()`: session, role, `signIn`/`signUp`/`verifySignupOtp`/`resendSignupOtp`/`requestPasswordReset`/`verifyRecoveryOtp`/`updatePassword`/`signOut`, `authedFetch`; adds a parked pre-sign-in cart item once a session exists |
| `src/lib/landing.tsx` | Landing content defaults/types, `mergeLandingContent()`, shared storefront provider |

### Brand colours

The brand palette (sampled from the current logo, kept until the AffordableComfort
artwork replaces it) is defined once in `frontend/src/styles/globals.css` and
exposed as Tailwind tokens, so new UI should use these utilities instead of raw
hex values:

| Token | Hex | Logo source | Example utilities |
|---|---|---|---|
| `brand` | `#8B1C5E` | Deep plum roof/canopy | `bg-brand`, `text-brand`, `border-brand` |
| `brand-hover` | `#70154B` | Darker plum for hover/pressed states | `hover:bg-brand-hover` |
| `brand-soft` | `#F6E8EF` | Blush background accent | `bg-brand-soft` |
| `brand-brown` | `#5C2D1B` | Warm brown logo wordmark | `text-brand-brown` |

The storefront brand panel, discount labels and sale badges use `brand`. Success,
warning and danger colours remain semantic status colours (for example “Added to
cart” and stock/order alerts).

The logo asset lives at `frontend/public/images/shara-logo.png` and is rendered
through `src/components/BrandLogo.tsx` in the storefront header/footer and admin
header/sign-in.

Storefront contact details are centralised in `src/lib/store.ts`: the Osun State
location and the sales line `+234 902 137 6882` used for both calls and WhatsApp.
Override the contact values with `NEXT_PUBLIC_CONTACT_PHONE`,
`NEXT_PUBLIC_WHATSAPP_NUMBER` and `NEXT_PUBLIC_CONTACT_EMAIL` (see
`frontend/env.example`).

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

## Deployment on Vercel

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
NEXT_PUBLIC_APP_URL=https://affordablecomfort.ng
```

`NEXT_PUBLIC_APP_URL` is only used by the API index page (the JSON route list at
`/`), which links to the storefront; set it to the live domain so that link is
not `http://localhost:3000` in production.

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
| Environment variables | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_CURRENCY`, `NEXT_PUBLIC_SITE_URL` |

`NEXT_PUBLIC_API_URL` must be Project 1's domain (`https://api.affordablecomfort.ng`
in production, no trailing slash). Without it the storefront falls back to
`http://localhost:3001` and every request fails in the browser.

`NEXT_PUBLIC_SITE_URL` is optional: canonical and Open Graph URLs default to
`https://affordablecomfort.ng` (see `frontend/src/lib/site.ts`), so you only set
it to override that origin.

Do **not** point `NEXT_PUBLIC_API_URL` at the storefront's own domain
(`https://<storefront>.vercel.app`): that deployment only serves Next.js pages,
so every `/api/*` request returns an HTML 404 from Next.js. Because
`NEXT_PUBLIC_*` values are baked in at build time, changing the variable requires
a fresh storefront redeploy.

CORS needs no configuration on either side: the API answers with
`Access-Control-Allow-Origin: *` and authentication uses a bearer token rather
than cookies, so no credentials are sent.

### Deploying from the CLI (until Git is connected)

The two Vercel projects are **not linked to GitHub yet**: `vercel git connect`
fails with `You need admin or write access to the repository "shara-bededdings"`
because the Vercel login (`whytecleaners-9315`) is not the repository owner.
Until the owner runs `vercel git connect` from an account with admin access (or
adds that GitHub user as a collaborator), **pushing to GitHub does not trigger a
deployment** — that is why commits can sit on `main` while production stays on
an older build. Deploy from the repo instead:

```bash
cd "/Users/mac/Documents/Shara Beddings" && vercel --prod --yes   # API project (repo root)
cd frontend && vercel --prod --yes                                # storefront project
```

Both commands need to be run after any change that must reach production.

### Custom domain — affordablecomfort.ng

Both projects are already attached to the domain in Vercel:

| Domain | Vercel project | Purpose |
|---|---|---|
| `affordablecomfort.ng` | `shara-beddings` | Storefront (apex, canonical) |
| `www.affordablecomfort.ng` | `shara-beddings` | `308` redirect to the apex |
| `api.affordablecomfort.ng` | `shara-beddings-api` | Express API |

The domain is registered at a third-party registrar (Go54 nameservers
`nsc.go54.com` / `nsd.go54.com`). To move DNS to Vercel, replace those two
nameservers at the registrar with the ones Vercel intends for the domain (the
same pair `reloved.ng` already uses):

```
ns1.vercel-dns.com
ns2.vercel-dns.com
```

Vercel then owns the zone and serves the apex `ALIAS`, `www` and `api` records
itself — no hand-made records are needed. If DNS has to stay at the registrar
instead, point the domain at Vercel with these records (values come from
`vercel domains verify`):

- `A @ 216.198.79.1` and `A @ 64.29.17.1` (or `ALIAS @ cname.vercel-dns.com`)
- `CNAME www cname.vercel-dns.com`
- `CNAME api f3d5a81c94d0d228.vercel-dns-017.com`

Nameserver changes propagate in minutes to a few hours. Watch it with:

```bash
vercel domains verify affordablecomfort.ng      # "Valid Configuration" once live
vercel domains verify api.affordablecomfort.ng
```

Once the domains resolve, finish the cut-over in this order:

1. **Storefront project → `NEXT_PUBLIC_API_URL=https://api.affordablecomfort.ng`**
   then redeploy — `NEXT_PUBLIC_*` values are baked in at build time.
2. **API project → `NEXT_PUBLIC_APP_URL=https://affordablecomfort.ng`** so the API
   index links to the new shop.
3. **Supabase → Authentication → URL Configuration**: Site URL
   `https://affordablecomfort.ng`, plus `https://affordablecomfort.ng/**` and
   `https://www.affordablecomfort.ng/**` as redirect URLs. OTP flows use the
   browser origin, so the `*.vercel.app` hosts keep working until you remove them.

The old `shara-beddings.vercel.app` and `shara-beddings-api.vercel.app` aliases
stay valid, so nothing breaks while DNS propagates.

### Verifying a deploy

```bash
BASE=https://api.affordablecomfort.ng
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

## Installation & Setup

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
NEXT_PUBLIC_CURRENCY=NGN
```

Only `NEXT_PUBLIC_*` variables reach the browser, and all four are safe to expose:
the publishable key grants nothing beyond the `anon` role. `NEXT_PUBLIC_CURRENCY`
is only a fallback for legacy rows and defaults to `NGN`. Each product stores its
own `currency` (`NGN` or `USD`) in the database, so admins pick the currency per
product and prices always show in that currency with two decimal places.

**Sample catalogue rows.** The storefront shows an empty state until products
exist. For local work you can load four placeholder products (all `sku` values
start with `DEV-`):

```bash
supabase db query --remote=<ref> -f supabase/seed-dev-products.sql
# remove them again:
supabase db query --remote=<ref> "delete from public.products where sku like 'DEV-%'"
```

**Signing up (OTP only).** `supabase/config.toml` declares
`auth.email.enable_confirmations = true` and `auth.email.otp_length = 6`
(`AUTH_OTP_LENGTH = 6` in `frontend/src/lib/auth.tsx`), pushed with
`supabase config push`. The flow is strictly one-time codes — no email links are
handled:

1. `/signup` collects first name and surname separately (stored in
   `profiles.first_name` / `profiles.last_name`; `profiles.full_name` is
   generated) and one password field with a show/hide eye, then calls `signUp()`;
   Supabase emails a 6-digit code.
2. `/verify-email?email=…&next=…` submits it with
   `verifyOtp({ email, token, type: 'email' })`, starts the session and redirects
   to `next` — `/cart`, `/checkout` or `/account` depending on where the customer
   started. A flow with no destination of its own ends on `/account?welcome=1`,
   which shows a welcome panel with a "Start shopping" button instead of an empty
   dashboard; flows started from a product page go back to that product.
3. `/forgot-password` → `/reset-password` uses
   `verifyOtp({ email, token, type: 'recovery' })` and `updateUser({ password })`.

Because the cart is per-account there is no guest cart: tapping "Add to cart"
while signed out parks the product in `sessionStorage`
(`frontend/src/lib/pendingCart.ts`) and sends the shopper to sign in. Once the
session starts — after sign-up, that is right after the OTP is confirmed — the
parked product is added to the real cart automatically (items already in the
cart are skipped), so the tap is not lost by the time they come back.

**Email setup (done).** The live project sends auth mail through Resend SMTP
(`smtp.resend.com:465`, sender `AffordableComfort <info@affordablecomfort.ng>`,
key stored only in Supabase Auth settings), and the OTP templates in
`supabase/templates/` are installed with `supabase config push`. Both templates
use `{{ .Token }}` only, so the email contains the 6-digit code the app asks for.
If you change a template, edit the file and re-push (`supabase config diff` then
`supabase config push --remote=dlnnvvnotebhcnhsnqxh --yes`) — pushing templates
only works while custom SMTP is configured on the project.

Three pre-created accounts exist for testing:

| Account | Role | Password |
|---|---|---|
| `dev.customer@shara-beddings.dev` | customer | `SharaDevTest123!` |
| `dev.shopper@shara-beddings.dev` | customer | `SharaDevTest123!` |
| `dev.admin@shara-beddings.dev` | admin | `SharaDevTest123!` |

They were created while confirmations were off, so they skip the OTP step and
are only useful for sign-in/admin testing. Use a real inbox to test verification.
Remove them with `delete from auth.users where email like 'dev.%@shara-beddings.dev'`
(profiles, carts and orders follow via `on delete cascade`).

### Scripts

| Script | What it does |
|---|---|
| `scripts/admin-check.sh <email> <password>` | Signs in the way the storefront does, reads the role out of the JWT, then calls the API with and without the token: public routes, `401` when signed out, `200`/`403` on `/api/admin/*`. Use it to prove a promotion worked. |
| `scripts/promote-admin.sh <email>` | Sets `app_metadata.role = "admin"` for an existing account (same effect as the dashboard) and confirms it stuck. Sign out and back in afterwards — the claim is baked into the token at sign-in. Once one admin exists, further promotions/demotions can be done in the panel at `/admin/users`. |
| `scripts/get-token.sh <email> <password>` | Prints just the access token, for curl. Tokens last an hour and carry the role from sign-in time, so re-run after a promotion. |

All three need the root `.env` (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`) and
`.env.migration` (`SUPABASE_DB_PASSWORD`).

### Supabase
1. Create a project at supabase.com (this app uses `shara-bededdings`, ref
   `dlnnvvnotebhcnhsnqxh`)
2. Apply, in order:
   - `supabase/schema.sql` — tables, indexes, triggers, storage bucket, plus
     `order_delivery_fee`/`order_totals`/`create_order`, `store_settings`, the
     review trigger and the nullable `order_items.product_id`
   - `supabase/seed.sql` — 7 categories, size guide, material care
   - `supabase/policies.sql` — **RLS, revokes and function grants; do not skip this**
3. Get the publishable key from Project Settings → API Keys
4. Promote your own account to admin (`app_metadata.role = "admin"`) — see
   [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin)

## Features Ready for AffordableComfort

Product catalog with category filtering and search  
Shopping cart with persistent storage and server-side totals  
Atomic checkout with stock checks and decrement  
Order history for customers, order management for admins (`/admin/dashboard`)  
Admin UI for products, gallery photos, homepage placements/visibility, order statuses, delivery fees and the landing page  
Size guide and material care pages  
Product reviews gated to customers with a delivered order, with the verified-purchase badge derived server-side  
Category-based product organization  
Full API for frontend consumption  
Unit tests for API helpers and SQL invariants (`npm test`)  
Vercel-ready deployment configuration  
Supabase database schema complete  

## Next Steps

1. **Integrate a payment provider** (Stripe Checkout + webhook updating
   `payment_status`, or a local provider). Orders currently start as `pending`.
2. **Replace the `DEV-` placeholder products** with real stock and photos via
   `/admin/dashboard`, remove the `dev.*` test accounts, and finish live email
   setup: custom SMTP plus the OTP templates in `supabase/templates/` (see
   [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#email-confirmation-and-otp-emails)).
3. **Deploy both projects to Vercel** (API root + `frontend/`) with
   `NEXT_PUBLIC_API_URL` pointing at the API domain.
4. **Add email notifications** (order confirmation, shipped) — needs SMTP or a
   provider.
5. **Launch and iterate** based on customer feedback.

## Remaining Known Issues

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
- Signup and password recovery are OTP-only. Auth mail goes out via Resend SMTP
  with the `supabase/templates/` OTP templates applied; keep the Resend API key
  and `auth.email.smtp.pass` in sync if the key is rotated.

## Support

This project is structured as an API-first solution:
- Backend API handles all business logic
- Supabase manages database only
- Frontend consumes the API
- All components are modular and replaceable

Built for AffordableComfort (affordablecomfort.ng)