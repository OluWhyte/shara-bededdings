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
2. **categories** - The shop's own category list, in display order: Bedsheets, Duvet Sets, Mattresses, Mattress Toppers, Mattress Protectors, Pillows, Towels, Blankets, Rugs & Mats, Curtains, Window Blinds, Combos & Bundles (seeded by `supabase/seed.sql`, extensible from the admin product form)
3. **products** - Main product catalog with bedding specifications (size, material, thread count, colors) and colour swatches tagged to photos
4. **product_sections** - Curated homepage placements (`best_of_sale`, `new_trending`, `shop_the_look`)
5. **product_images** - Product image gallery with primary/secondary flags
6. **cart_items** - Shopping cart (user-based and session-based)
7. **orders** - Order records with payment status, delivery address and the delivery fee charged
8. **order_items** - Individual items within each order, each snapshotting the product as sold (`product_name`, `product_slug`, `product_sku`, `product_brand`, `product_size`, `product_color`, `product_image_url`, `price`) so a deleted product still renders in order history; the photo is the single one the customer was shown (chosen colour's swatch photo, else the hero, else the first gallery photo). `product_snapshot` (jsonb) keeps the rest of the public product page as it was at checkout — category, description, size/colour/material/thread count/pattern, care instructions, price + compare-at + currency, colour swatches — with blank fields left out and hidden ones (stock, flags, reviews) never stored; the order pages render from it, so editing or deleting the product later cannot rewrite an order
9. **size_guide** - Size specifications by category and dimension
10. **material_info** - Care instructions by material type
11. **reviews** - Product reviews and testimonials
12. **landing_page_content** - Storefront landing page copy and media
13. **store_settings** - Singleton delivery fee and free-delivery threshold per currency (`NGN`/`USD`), editable at `/admin/delivery`

**Key Features:**
- **API-owned operations**: the database has no triggers and no stored
  procedures. Every operation is one function in the service layer that runs
  inside one Postgres transaction (`db.js` + `orders.js`, `payment-ops.js`,
  `catalog.js`, `cart.js`, `accounts.js`, `reviews.js`) — all in, or nothing
- RLS enforced on every table (see `supabase/policies.sql`), which is what keeps
  the publishable key on the storefront harmless
- Category-based product filtering and search
- Size guide and material care data
- Review system whose "verified purchase" badge is derived from delivered orders
  by the API when the review is written
- Atomic order creation (`orders.createOrder`): pricing, stock check and
  decrement, order/item writes and cart clear in one transaction
- Admin user directory read from `auth.users` through the `account_directory`
  view (the API's own role `app_api` cannot reach the `auth` schema directly);
  role changes go through the narrow `account_roles` view
- JSON columns for flexible options (selected_options, colour variants)

## Security Model

**The API service owns every operation.** The database holds data definitions
only — tables, constraints, indexes and RLS policies. There are no triggers and
no stored procedures. Each operation (creating an order, reserving and restoring
stock, the payment state machine, the abandoned-checkout sweep, profile
creation, review badges, `updated_at` timestamps) is a function in the API that
runs inside one Postgres transaction, so it either completes in full or changes
nothing.

The API connects to Postgres as its own login role, `app_api`
(`supabase/api_role.sql`) over `DATABASE_URL`. That role is not a table owner and
cannot bypass RLS; the policies grant it the tables the API serves. The
publishable key held by the storefront still only ever reaches the `anon` and
`authenticated` policies, so on its own it remains harmless.

| Identity | Established by | Can do |
|---|---|---|
| `anon` | publishable key, no token | read the public catalogue only |
| `authenticated` | user JWT (PostgREST) | own profile, own cart, read own orders and reviews |
| `admin` | same JWT with `app_metadata.role = "admin"` | write the catalogue, all orders, storage uploads |
| `app_api` | `DATABASE_URL` (server-side only) | the API's own operations |

- `SUPABASE_SERVICE_ROLE_KEY` is **not used anywhere** — not in `.env`, not in
  code.
- **`DATABASE_URL` is a server-side secret with the API's authority.** Never put
  it in `frontend/`, never give it a `NEXT_PUBLIC_` prefix, never log it. A
  leaked `DATABASE_URL` is equivalent to the API's own access — the deliberate
  trade-off of moving every operation into the service.
- Admin rights come from a JWT claim signed by Supabase Auth, so a user cannot
  self-promote. To create an admin, see
  [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin).
- Public review reads use a denormalised `reviews.reviewer_name`, so the
  `profiles` table (names + phone numbers) is never exposed to anonymous
  visitors. `reviews.createReview()` derives `reviewer_name` and
  `verified_purchase` server-side (the badge from a delivered order), and direct
  writes to `reviews` from PostgREST are revoked.
- Orders cannot be forged: `INSERT` on `orders`/`order_items` is revoked from
  `anon` and `authenticated`, and `orders.createOrder()` prices every line from
  the `products` table, applies the store's own delivery/tax rules
  (`order-rules.js`), locks and decrements stock, and clears the cart in one
  transaction. Totals are never read from the request body, and each order keeps
  the fee that applied when it was placed.
- Online payments never trust the browser: the price comes from the order row,
  the reference is minted server-side with 96 random bits, and an order turns
  `paid` only after Paystack's verify response says `success` *and* its amount
  and currency match the order exactly. `paymentOps.settleOrderPaid()` re-checks
  the reference, the amount against `orders.total` x100 and the currency against
  the order row inside its transaction, and leaves an already-paid order
  untouched.
- Only one checkout is ever live per order: `paymentOps.beginPayment()` hands
  back a reference minted in the last 30 minutes (`in_progress`) instead of
  minting a second payable one, so two tabs cannot be charged twice. A
  gateway-confirmed payment whose amount or currency does not match the order is
  refused *and recorded* on the order (`payment_status = 'failed'` plus the
  mismatch as `payment_gateway_response`), so it can be reconciled by hand and
  is never silently dropped.
- Stock is never held for ever: `orders.createOrder()` flags
  `orders.stock_reserved`; cancelling the order — the admin status change in
  `orders.setOrderStatus()` or the `orders.expireUnpaidOrders()` sweep — gives
  the units back in the same transaction that clears the flag, so it happens
  exactly once and seeded/legacy rows are never restocked. The sweep runs after
  the payment window (`ORDER_PAYMENT_WINDOW_MINUTES`, default 120, floor 60).
  It runs lazily on checkout/payment requests and, so stock is returned even when
  nobody is shopping, on a schedule: `GET /api/cron/expire-orders`, called by
  Vercel Cron (see "Scheduled sweep" below).

## Custom Backend API (server.js)

**36 API Endpoints.** The Access column shows `public`, `signed-in`, `admin` or
`cron` (Vercel Cron only).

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
| `GET /api/cart/totals` | `signed-in` | Delivery/tax quote for the cart (same rules `orders.createOrder` uses) |
| `POST /api/cart` | `signed-in` | Add item (merges per user + product) |
| `PATCH /api/cart/:item_id` | `signed-in` | Set quantity |
| `DELETE /api/cart/:item_id` | `signed-in` | Remove item |
| `POST /api/orders` | `signed-in` | Create order atomically via `orders.createOrder` (server prices, stock, totals) |
| `GET /api/orders` | `signed-in` | Own order history |
| `GET /api/orders/:userId` | `signed-in` | Own orders (admin: anyone's) |
| `POST /api/orders/:id/pay` | `signed-in` | Start, resume or restart Paystack hosted checkout for an own order; returns `authorization_url`, `reference`, `amount_cents`, `currency` (`resumed: true` when the still-open checkout is handed back). `409 PAYMENT_IN_PROGRESS` / `ORDER_ALREADY_PAID` / `PAYMENT_MISMATCH` / `ORDER_CANCELLED`; `503 PAYMENTS_NOT_CONFIGURED` while Paystack env is unset |
| `POST /api/payments/verify` | `signed-in` | Confirm a `reference` with Paystack for an own order and settle it (`paid`/`failed`). Idempotent; safe after the webhook already ran |
| `POST /api/payments/webhook` | `public` | Paystack webhook. HMAC-SHA512 signature verified over the raw body, then the transaction is re-verified with Paystack before anything is written |
| `GET /api/cron/expire-orders` | `cron` | Scheduled abandoned-checkout sweep (`orders.expireUnpaidOrders()`). Called by Vercel Cron only — needs `Authorization: Bearer <CRON_SECRET>`, anything else is `401` (`CRON_UNAUTHORIZED`, or `CRON_NOT_CONFIGURED` when the variable is unset). Returns `{ success, status, expired, minutes }` |
| `GET /api/products/:productId/review-eligibility` | `signed-in` | `{ can_review, has_open_order }` for the product page's review form |
| `POST /api/reviews` | `signed-in` | Submit a review (requires a delivered order for that product) |

Every response that carries an order — `POST /api/orders`, `GET /api/orders`,
`GET /api/orders/:userId`, `GET /api/admin/orders`, `PUT /api/admin/orders/:id/status`
and the order list inside `GET /api/admin/users/:id` — includes the same flattened
delivery fields next to the row: `customer_name` (the `delivery_address.full_name`
snapshot, else `first_name` + `last_name`) plus `delivery_line1`, `delivery_line2`,
`delivery_city`, `delivery_region`, `delivery_postal_code`, `delivery_country` and
`delivery_phone`. They are selected by `ORDER_ADDRESS_COLUMNS` in `orders.js`; the
raw `delivery_address` jsonb is still returned unchanged.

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
| `POST /api/admin/categories` | Create a category from the product form (`{ name }`); the slug is derived from the name |
| `DELETE /api/admin/products/:id` | Delete product (orders keep the name, photo and price they were bought with; the one photo a line shows stays in Storage, the rest of the product's photos are removed) |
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
- Online payment via Paystack hosted checkout: the order is saved first, then
  the shopper is sent to Paystack, and the order turns `paid` only after the
  gateway is verified server-side (return page or webhook). Payment is the only
  way an order is completed - there is no WhatsApp/offline fallback; while the
  Paystack env is unset the storefront cannot take payment at all
- Purchase-gated reviews with a server-derived verified-purchase badge: the review form only appears for customers whose order for the item has been delivered, and `POST /api/reviews` rejects anyone else with `403`
- Size guides and material care info
- Admin-editable landing page (hero video/image + copy, banner, headings, video CTA)
- Admin-editable delivery fee and optional free-delivery threshold per currency (`/admin/delivery`)

## Online payments (Paystack)

Checkout saves the order first, then asks the API to start **Paystack hosted
checkout**. The shopper pays on Paystack's page and comes back to
`/orders?reference=…`; the order only turns `paid` once the gateway has been
verified server-side. Nothing about the price or the payment status is ever
taken from the browser.

The flow, in three steps:

1. `POST /api/orders/:id/pay` → `paymentOps.beginPayment()` mints a fresh
   reference (`SB-<order-id prefix>-<24 hex>`) and returns the amount, currency
   and email straight from the order row; the API then initialises Paystack's
   hosted checkout for exactly that amount and returns `authorization_url`.
2. The shopper pays and is sent back to `/orders?reference=…`, or Paystack
   calls `POST /api/payments/webhook`.
3. `POST /api/payments/verify` (from the return page) or the webhook asks
   Paystack what really happened, and only `paymentOps.settleOrderPaid()` can
   make the order `paid`. It runs in one transaction that re-checks the
   reference, the amount against `orders.total` x100 and the currency against
   the order row, and leaves an already-paid order untouched.

Every reference ever minted for an order is kept in `orders.payment_references`,
so a payment that lands on an older reference still settles the order. The
return page and the webhook can both run; settlement is idempotent.

**One live checkout per order.** `paymentOps.beginPayment()` answers `in_progress`
when a reference was minted less than 30 minutes ago, so a second tab or a
double-click cannot open a second payable checkout for the same order. `POST
/api/orders/:id/pay` then asks Paystack what became of that reference:

- paid → settled; answers `409 ORDER_ALREADY_PAID` (or `ORDER_CANCELLED`);
- dead (`failed` / `abandoned` / `reversed`) → recorded as failed, a fresh
  checkout is minted and returned;
- still open → the same Paystack page is handed back (`resumed: true`), and if
  no page was ever recorded (the tab was closed mid-initialise) the API answers
  `409 PAYMENT_IN_PROGRESS` rather than charging the order twice.

`paymentOps.recordPaymentCheckout()` stores that page — owner/admin only, the
current reference only, and only `https://checkout.paystack.com/...` URLs.

**Mismatches are recorded, not dropped.** When Paystack reports `success` with an
amount or currency that differs from the order total, the order is *not* marked
paid: `paymentOps.settleOrderFailed()` sets `payment_status = 'failed'` and
writes a note such as "Gateway confirmed NGN 1.00 for SB-…, but the order total
is NGN 5000.00 - the order was not marked paid. Reconcile or refund by hand."
(`payments.js: mismatchNote`) into `orders.payment_gateway_response`. The verify
route answers with `rejected: true` and the webhook logs the mismatch; the order
stays payable so the customer can try again while the admin sees what happened.

**Stock comes back.** `orders.createOrder()` sets `orders.stock_reserved` when it
decrements stock. Cancelling the order gives the units back in the same
transaction that clears the flag, so it happens exactly once and only for orders
that reserved stock (seeded/legacy rows are never restocked):

- `PUT /api/admin/orders/:id/status` with `status: "cancelled"` →
  `orders.setOrderStatus()` locks the order, sets `cancelled` and
  `stock_reserved = false`, and adds the units back;
- the abandoned-checkout sweep `orders.expireUnpaidOrders()` — called
  best-effort on `POST /api/orders` and `POST /api/orders/:id/pay` — cancels
  unpaid `stock_reserved` orders older than the payment window
  (`ORDER_PAYMENT_WINDOW_MINUTES`, default 120, clamped to at least 60) and
  restocks them the same way;
- the same sweep on a clock: `GET /api/cron/expire-orders`, called by Vercel
  Cron.

### Scheduled sweep (Vercel Cron)

`vercel.json` carries a `crons` entry for `/api/cron/expire-orders`, so the sweep
also runs when no customer is shopping — an abandoned checkout releases its stock
at the scheduled time instead of waiting for the next visitor. Vercel Cron calls
the route with `GET` and, when `CRON_SECRET` is set on the API project, adds
`Authorization: Bearer <CRON_SECRET>`. The route checks that header with a
constant-time compare and refuses anything else, so strangers cannot trigger
writes:

- `401 CRON_UNAUTHORIZED` — no/incorrect/badly-shaped `Authorization` header;
- `401 CRON_NOT_CONFIGURED` — this deployment has no `CRON_SECRET`, so no caller
  can be accepted (also logged to the function output);
- `200 { success: true, status, expired, minutes }` — `expired` is how many
  orders were cancelled and restocked by this run;
- `503 DB_UNAVAILABLE` / `500` — the sweep hit a database error; non-2xx makes
  the failure visible in Vercel's cron log.

The route reads nothing from the request; the only side effect is the sweep the
lazy call sites already run.

**Schedule and plan limits.** The current expression is `0 3 * * *` (03:00 UTC
≈ 04:00 Lagos, once a day). That is what the Hobby plan allows: Hobby limits
cron jobs to **once a day**, and a sub-daily expression such as `*/15 * * * *`
fails the deployment with "Hobby accounts are limited to daily cron jobs". Cron
jobs exist on every plan — Pro is only needed for the more frequent schedule.
On Pro, change `schedule` to `*/15 * * * *` in `vercel.json` and redeploy;
nothing else changes. Crons fire against production deployments only.

### Configuration

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | root `.env` (Vercel: API project) | Session-pooler string for the API's own role, `app_api` (see below). **Required** — every operation in the API runs over this connection |
| `DATABASE_CA` | root `.env` (optional) | PEM trust anchor overriding the pinned Supabase root CA |
| `PAYSTACK_SECRET_KEY` | root `.env` (Vercel: API project) | Paystack secret key (`sk_test_…` first). Server-side only — never `NEXT_PUBLIC_`, never in `frontend/` |
| `PAYSTACK_CURRENCIES` | root `.env` | Currencies the account may charge, comma separated. Default `NGN` (Paystack settles in its account country's currency) |
| `PAYSTACK_CHANNELS` | root `.env` | Channels on the hosted page. Default `card,bank_transfer,ussd` |
| `ORDER_PAYMENT_WINDOW_MINUTES` | root `.env` | Minutes an unpaid order may hold its stock before `orders.expireUnpaidOrders()` cancels it and restocks. Default `120`; values below `60` (and non-numbers) are clamped/ignored |
| `CRON_SECRET` | root `.env` (Vercel: API project) | Shared secret for `GET /api/cron/expire-orders`. Vercel Cron sends it as `Authorization: Bearer <CRON_SECRET>`; the route answers `401 CRON_NOT_CONFIGURED` while it is unset |
| `NEXT_PUBLIC_APP_URL` | root `.env` | Storefront origin; Paystack returns the shopper to `<NEXT_PUBLIC_APP_URL>/orders` and appends `?trxref=…&reference=…` itself |

`PAYSTACK_SECRET_KEY` is required for checkout to complete. While it is unset,
`POST /api/orders/:id/pay` answers `503 PAYMENTS_NOT_CONFIGURED`,
`POST /api/payments/verify` refuses to run and the webhook ignores events, so no
order can become `paid`. Checkout never falls back to WhatsApp or a manual path:
the order stays unpaid on "Your orders" with a "Pay now" button that retries.

### One-time database setup

> **Done for this project on 2026-12-25**: `app_api` + `DATABASE_URL` + the
> `schema.sql`/`policies.sql` cutover are applied and verified live (see
> [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) section 15). The steps below are what
> a fresh project needs.

1. Run `supabase/api_role.sql` with a long random password substituted for
   `CHANGE-ME-STRONG-PASSWORD`, then re-run `supabase/policies.sql` (its section
   15 grants `app_api` the API tables, the `account_directory` and updatable
   `account_roles` views and the `app_api_access` RLS policies). `schema.sql`,
   `seed.sql` and `policies.sql` were already applied to the `shara-bededdings`
   project; this change also drops the old triggers and functions (the new
   code does not use them).
2. Build `DATABASE_URL` from **Project Settings → Database → Connection string
   → Session pooler**, using that role:
   `postgresql://app_api.<project-ref>:<password>@aws-1-<region>.pooler.supabase.com:5432/postgres`
   No `sslmode` is needed: `db.js` pins the **Supabase Root 2021 CA** as the
   trust anchor and verifies the server certificate and hostname itself (with
   pg 8.x, `sslmode=require`/`verify-full` fail against Supabase's self-signed
   chain; `normalizeDatabaseUrl()` strips TLS query params for that reason, and
   an explicit `sslmode=disable` still opts out for a local database). Set
   `DATABASE_CA` to a PEM to rotate the CA without a code change.
3. `payment_service` / `PAYMENTS_DATABASE_URL` are retired: the old settlement
   role has no login and no privileges any more (policies.sql section 14 tries to
   drop it and leaves a notice if the executing role is not allowed to).
4. **Cutover order matters** — `schema.sql` / `policies.sql` drop the old
   functions the previously deployed API still called. Deploy the new API code
   first, then run the SQL:
   1. create the role + password (`api_role.sql` committed, passwords not in
      git) and set `DATABASE_URL` on the API project;
   2. deploy the new API build (it does not call any SQL function);
   3. run `supabase/schema.sql`, `supabase/policies.sql` (drops the triggers and
      old functions) — the live site keeps working because nothing in the new
      code path was dropped.

   Executed that way on 2026-12-25: the new build went live at 12:33:46Z and the
   two SQL files committed at 12:34:12Z (26 s later, one transaction), so the
   window in which the deployed build could log `permission denied` was under
   half a minute.

### Webhook

In the Paystack dashboard (test mode first): **Settings → API Keys & Webhooks**:

- **Webhook URL** = `https://<api-domain>/api/payments/webhook` — for this
  deployment `https://api.affordablecomfort.ng/api/payments/webhook`. The route
  verifies the `x-paystack-signature` HMAC-SHA512 over the raw body, ignores
  anything that is not a charge event we recognise, and then re-verifies the
  transaction with Paystack before settling — so a replayed webhook cannot pay
  an order twice.
- **Callback URL** = `https://<storefront-domain>/orders` — for this deployment
  `https://affordablecomfort.ng/orders`. Only a fallback: every transaction is
  initialised with its own `callback_url` (`<NEXT_PUBLIC_APP_URL>/orders`), and
  Paystack appends `?trxref=…&reference=…` when it redirects, which is what
  `/orders` reads before calling `/api/payments/verify`.

### Test mode

Paystack test card: `4084 0840 8408 4081`, any future expiry, CVV `408`, PIN
`0000`, OTP `123456`. The Paystack dashboard's test mode also offers
`test_otp` / bank-transfer and USSD simulations. A test payment settles a real
order row, so delete the test orders afterwards.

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
| `src/pages/checkout.tsx` | Delivery form pre-filled from the saved address (still editable) → `POST /api/orders` → Paystack hosted checkout (an order that cannot be paid stays unpaid on `/orders` with "Pay now") |
| `src/pages/orders.tsx` | Order history with status, line items, totals and address |
| `src/pages/admin/login.tsx` | Dedicated admin sign-in (`/admin/login`); rejects non-admin accounts |
| `src/pages/admin/dashboard.tsx` | Admin overview (`/admin/dashboard`): stats, recent orders, low stock, quick actions |
| `src/pages/admin/products.tsx` | Admin products (`/admin/products`): product CRUD. The form shows only the card/homepage essentials (name, category, short description, price, stock, photo, visibility); size, colour, material, care, full description, slug, brand, SKU, gallery photos, colour swatches and homepage carousels are folded into a collapsed "More details for the product page" section and are all optional. The Category dropdown carries the shop's categories plus "+ New category…", which swaps in a text input and creates the category (`POST /api/admin/categories`) so a product never has to be filed under a category that does not fit |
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
curl -s $BASE/api/categories      # 12 rows - this proves it reached Supabase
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
`node --watch server.js` and `next dev` side by side and stops both on Ctrl+C.
The API watches the modules it loaded, so editing `server.js`, `orders.js`, … in
dev restarts it automatically while Next hot-reloads the storefront — without
that, a long-running API keeps serving its old SQL from memory. The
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
   - `supabase/schema.sql` — tables, indexes, constraints, storage bucket, the
     `account_roles` / `account_directory` views and the drops of the old
     triggers/functions (no triggers, no stored procedures: the API owns every
     operation)
   - `supabase/seed.sql` — the 12 shop categories (plus the in-place upgrade for
     the older list: products are re-filed and retired categories removed),
     size guide, material care
   - `supabase/api_role.sql` — creates the API's own login role `app_api` (set a
     real password first)
   - `supabase/policies.sql` — **RLS, revokes, the `app_api` grants and RLS
     policies; do not skip this**
3. Build `DATABASE_URL` for `app_api` from Project Settings → Database →
   Connection string → Session pooler and set it on the API project
4. Get the publishable key from Project Settings → API Keys
5. Promote your own account to admin (`app_metadata.role = "admin"`) — see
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

1. **Switch on online payment.** Paystack hosted checkout is wired up end to
   end and the database side is live (`api_role.sql`, `DATABASE_URL` and the
   section 15 grants — 2026-12-25); set `PAYSTACK_SECRET_KEY` (test key first),
   add the webhook URL in the Paystack dashboard, run a test-mode purchase, then
   swap in the live key. See
   [Online payments (Paystack)](#online-payments-paystack).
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

- Online payment works in code, and `DATABASE_URL` and `PAYSTACK_SECRET_KEY` are
  both set on the API project; `CRON_SECRET` is set too. What is left is a
  dashboard task: the Paystack webhook
  (`https://api.affordablecomfort.ng/api/payments/webhook`) and callback
  (`https://affordablecomfort.ng/orders`) must be registered in **Live** mode
  (each Paystack mode keeps its own settings), then one purchase should be run
  end to end. Without the key `/api/orders/:id/pay` answers 503 and no order can
  be paid. There is no WhatsApp/offline fallback.
- Stock is decremented when an order is created and returned when it is
  cancelled (`orders.setOrderStatus()`) or when an abandoned checkout expires
  (`orders.expireUnpaidOrders()`, after `ORDER_PAYMENT_WINDOW_MINUTES`). Both run
  in the same transaction that clears `orders.stock_reserved`, so a reserved
  order is restocked exactly once. Orders created before that flag existed
  (`stock_reserved = false`) are never restocked automatically — adjust those by
  hand. The sweep runs lazily on `POST /api/orders` and `POST /api/orders/:id/pay`
  and on a schedule through `GET /api/cron/expire-orders` (`crons` in
  `vercel.json`, guarded by `CRON_SECRET`). The schedule is `0 3 * * *` because
  the project is on Vercel's Hobby plan, which allows one run per day; stock from
  an abandoned checkout is therefore released on the next checkout or at ~04:00
  Lagos, whichever comes first. Raising it to every 15 minutes (`*/15 * * * *`)
  needs Pro, and while it is daily the storefront's "Sold out" / "Only N left"
  labels can be stale between runs — the checkout itself is never wrong, because
  it sweeps before it prices.
- `DATABASE_URL` carries the API's own data access. There is no service_role key
  anywhere, but this connection string is now a secret with real authority:
  server-side only, never in `frontend/`, never logged.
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