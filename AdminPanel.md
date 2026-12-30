# Admin Panel — UI and API Reference

The admin functionality has two layers:

- **UI:** the admin panel, separate from the storefront header, usable when signed
  in as an admin (see [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin)):
  - **`/login`** — customer sign-in (customers only; admins are redirected to the
    dashboard after signing in). `?next=/cart` or `?next=/checkout` is preserved
    through `/signup` and OTP verification; the default post-auth page is `/account`.
  - **`/signup`**, **`/verify-email`**, **`/forgot-password`**,
    **`/reset-password`** — customer auth journey. Sign-up and password recovery
    use 6-digit email OTPs only (no email-link handling); `/verify-email` redirects
    to the saved `next` destination once the code is accepted.
  - **`/admin/login`** — dedicated admin sign-in on a dark staff-only screen. A
    non-admin account is rejected and signed straight back out. Unverified staff
    accounts are sent to `/verify-email?email=…&next=/admin/login`; once verified
    admins land on `/admin/dashboard`.
  - **`/admin/dashboard`** — overview: product/order/low-stock/paid-revenue
    stats, recent orders, quick actions. All signed-in admin pages share the
    dark admin header (admin badge, storefront link, account email, sign out)
    and a side navigation (`Overview`, `Products`, `Orders`, `Users`,
    `Delivery fee`, `Landing page`).
  - **`/admin/products`** — product create / edit / delete. The form shows only
    what a product card and the homepage need (name, category, short
    description, price, old price, stock, main photo, active/show-on-homepage).
    **Category** ends with **+ New category…**, which swaps the dropdown for a
    text input and creates the category (see [Categories](#categories)).
    Size, colour, material, thread count, pattern, care instructions, full
    description, slug, brand, SKU, gallery photos, available colour swatches
    tagged to product photos and the **Homepage placement** checkboxes (Best of
    Sale, New & Trending, Shop the Look) are folded into a collapsed **More
    details for the product page (optional)** section — every field in it can
    be left blank, and blank fields are simply not shown on the storefront. The
    product list still has a **Show on homepage** checkbox on every row.
  - **`/admin/orders`** — order status and payment status updates, including the
    delivery fee captured with each order. Orders settled by Paystack show the
    paid timestamp, the channel (`card`, `bank_transfer`, `ussd`…), the payment
    reference and Paystack's gateway response. A settled order already shows
    `payment_status = 'paid'` because the API set it from Paystack's verify
    response; the admin form can still correct a status by hand. A payment
    Paystack confirmed but that does not match the order total is never marked
    paid — it shows as `payment_status = 'failed'` with a gateway response such
    as "Gateway confirmed NGN 1.00 for SB-…, but the order total is NGN 5000.00 -
    the order was not marked paid. Reconcile or refund by hand.", so the money
    can be reconciled instead of disappearing. Setting an order to `cancelled`
    puts its stock back automatically (exactly once). **Cancel order** is only
    offered while an order is `pending` or `processing` — once it is `shipped`
    the parcel is with the courier and the order can no longer be cancelled,
    and a `delivered`/`cancelled` order is finished. Cancelling a paid order
    asks for confirmation that the refund is done in Paystack, because the
    button only closes the order and returns stock; it does not move money.
    Shipped and delivered orders that were paid show **Mark refunded** instead,
    which records `payment_status = 'refunded'` (the order keeps its status)
    after the refund is made by hand. Status tabs (with counts) and a search box
    filter the list by fulfilment status, order ID, email, phone or product
    name. Each order is one card: a header with the customer, order ID, date and
    status badges, one line per product (thumbnail, name, quantity, line price),
    a footer with the totals and payment details, and a single action bar — so
    the badges and buttons appear once per order, never once per item. The card
    lays out for phones (tabs scroll, buttons share a row), tablets beside the
    sidebar, and wide desktop screens.
  - **`/admin/users`** — every account (email, name, phone, role, email
    verification, sign-up date, last sign-in, order count), searchable by email,
    name or phone. **View details** opens one account: profile editor (name,
    phone, saved delivery address), order history with items and status badges,
    the reviews that account wrote, and a role selector to promote a customer to
    `admin` or demote an admin back to `customer`. A role change reaches the
    user at their next sign-in, because the role lives in the token claim; an
    admin cannot change their own role from this screen.
  - **`/admin/delivery`** — edit the delivery fee and optional free-delivery
    threshold for Naira and US Dollars. Saving updates the storefront totals for
    future orders; existing orders keep the fee they were charged.
  - **`/admin/landing`** — edit the storefront landing page: hero background
    (video or image) and copy/buttons, image banner, section headings, and the
    video call-to-action. Supports image uploads for the hero, banner and video
    cover.
  - **`/admin`** — redirects to `/admin/dashboard` for admins, otherwise to
    `/admin/login`.
- **API:** the `/api/admin/*` routes below. The UI calls them, and they remain
  usable with `curl`.

## Authentication

Every `/api/admin/*` route requires a Supabase access token for a user whose
`app_metadata.role` is `"admin"`:

```
Authorization: Bearer <access_token>
```

- Missing / invalid token → `401`
- Valid token, not an admin → `403`

Two independent layers enforce this. `requireAdmin` rejects the request in the
API, and the `is_admin()` RLS policies reject it again in Postgres. Deleting the
middleware would still not let a customer write.

Getting a token (frontend):

```js
const { data } = await supabase.auth.signInWithPassword({ email, password });
fetch('/api/admin/products', {
  headers: { Authorization: `Bearer ${data.session.access_token}` }
});
```

See [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin) for how to grant
the admin role. The API never uses a service-role key, so there is nothing to
leak.

## Categories

Unlike Shopify — whose **Category** picker is a fixed standard taxonomy you
cannot extend, with the shop's own labels kept in the free-text **Product type**
and **Tags** fields — this shop's categories *are* its own list. They are seeded
by `supabase/seed.sql` (Bedsheets, Duvet Sets, Mattresses, Mattress Toppers,
Mattress Protectors, Pillows, Towels, Blankets, Rugs & Mats, Curtains, Window
Blinds, Combos & Bundles) and the admin product form can add to them, so a new
product is never forced into a category that does not describe it.

### `GET /api/categories`

Public. Every category in display order (`sort_order`), each with `id`, `name`,
`slug`, `description`. The storefront reads it for the homepage tiles, the
category navigation on `/products` and `/category/[slug]`, and the admin product
form for its dropdown.

### `POST /api/admin/categories`

Creates a category. `{ "name": "Bedside Lamps" }` → `201` with the new row. The
slug that `/category/<slug>` needs is derived from the name server-side, and the
row is appended to the display order.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | trimmed and whitespace-collapsed; max 60 characters |
| `slug` | string | no | derived from `name`; only API callers normally send it |
| `description` | string | no | shown under the category title |

A name that already exists, or one that would land on an existing slug
(`Rugs & Mats!` next to `Rugs & Mats`), answers `409` with
`code: "CATEGORY_EXISTS"`. A name with no letters or digits answers `400`.

In the product form, **Category** lists the categories and ends with
**+ New category…**. Choosing it swaps the dropdown for a text input: type the
name and press **Add** (or Enter) and the category is created and selected for
the product being saved.

## Products

### `GET /api/admin/products`

All products **including inactive ones** (the public `/api/products` shows active
only), each with `categories`, `product_images` and flattened
`homepage_sections`. Optional `?search=` matches `name` or `sku`; filter
punctuation is stripped and quoted, so searches with commas or parentheses
return results instead of a 500.

### `POST /api/admin/products`

`multipart/form-data`. Uploaded files go to the `product-images` Supabase Storage
bucket with the admin's own JWT and are recorded in `product_images`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | |
| `slug` | string | yes | unique; also used in the image path |
| `category_id` | uuid | no | from `GET /api/categories`; empty clears it. The form can create a new category inline (`+ New category…` → `POST /api/admin/categories`) and then sends its id |
| `brand` | string | yes | |
| `sku` | string | no | unique when present |
| `description` | string | no | |
| `short_description` | string | no | |
| `material` | string | no | |
| `thread_count` | int | no | |
| `size` | string | no | |
| `color` | string | no | |
| `color_variants` | JSON string | no | up to 8 colour options, e.g. `[{"name":"White","hex":"#ffffff","image_ref":"hero"}]`. Tag a colour to `hero`, `gallery:<uuid>`, `new-gallery:<index>`, or pass a direct `image_url`. References are resolved to final photo URLs in `products.color_variants`. |
| `pattern` | string | no | |
| `price` | number | yes | ≥ 0 |
| `currency` | string | no | `NGN` (default) or `USD`; stored on the product and used for display, cart and order totals |
| `compare_at_price` | number | no | ≥ 0; the old price, shown crossed out with a `% off` badge only when higher than `price` |
| `stock_quantity` | int | no | defaults to `0`; units on hand — `0` shows the product as sold out and blocks checkout |
| `low_stock_threshold` | int | no | defaults to the column value |
| `is_active` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `is_featured` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `show_on_homepage` | boolean | no | defaults to `true`; `false` hides the product from all homepage sections and the homepage grid while leaving it active in categories and on its product page |
| `homepage_sections` | JSON string | no | array of curated placements: `best_of_sale`, `new_trending`, `shop_the_look`. Replaces existing placements; `[]` clears them. "New arrivals" and the main product grid are automatic |
| `care_instructions` | string | no | |
| `image` | file | no | hero photo, ≤ 4 MB. Saved to `products.image_url` and mirrored into `product_images` as `is_primary = true` |
| `images` | files | no | up to 6 gallery photos appended to `product_images` |

Only `name`, `slug`, `brand` and `price` are required — the admin form fills the
slug from the name and defaults the brand to `AffordableComfort`, so in practice the admin
types a name and a price. Empty optional strings are stored as `NULL`, and the
storefront omits any product-page attribute (size, colour, material, thread
count, pattern, care) the admin left blank.

```bash
# Minimal product: name + price (+ the defaults the form sends)
curl -X POST http://localhost:3001/api/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -F 'name=Linen Sheet Set Double' \
  -F 'slug=linen-sheet-set-double' \
  -F 'brand=AffordableComfort' \
  -F 'price=85000' \
  -F 'image=@/path/to/sheet.jpg'
```

```bash
TOKEN='<admin access token>'

curl -X POST http://localhost:3001/api/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -F 'name=Egyptian Cotton Sheet Set' \
  -F 'slug=egyptian-cotton-sheet-set' \
  -F 'brand=AffordableComfort' \
  -F 'description=400 thread count sateen weave.' \
  -F 'size=Queen' \
  -F 'color=White' \
  -F 'price=129.99' \
  -F 'stock_quantity=20' \
  -F 'low_stock_threshold=5' \
  -F 'is_active=true' \
  -F 'image=@/path/to/sheet.jpg' \
  -F 'images=@/path/to/detail-1.jpg' \
  -F 'images=@/path/to/detail-2.jpg'
```

Returns `201` with the product row plus `categories`, `product_images` and
`homepage_sections`.

### `PUT /api/admin/products/:id`

**Partial update.** Only the keys present in the request body are written, so
`{ "price": 139.99 }` changes the price and leaves every other column intact.
Unknown keys are ignored. A new `image` replaces `image_url` and the primary
`product_images` row; `images` are appended to the gallery.

Sending `homepage_sections` replaces the product's curated placements (`[]`
clears them), even when no other field changes. Returns the updated row with
`product_images` and `homepage_sections`, `404` if the id does not exist, `409`
if the new slug/SKU collides with another product.

### Colour options

`products.color_variants` is stored as
`[{ "name": "White", "hex": "#ffffff", "image_url": "https://…" }]` (empty array
by default). `hex` is optional — the storefront derives a swatch colour from the
name when it is blank. In multipart requests the admin UI sends `image_ref`
placeholders so a colour can be tagged to a photo uploaded in the same save:

- `hero` — the product's main photo (`products.image_url`)
- `gallery:<uuid>` — an existing `product_images` row
- `new-gallery:<index>` — one of the `images` files uploaded in this request
- direct `image_url` — any safe http(s) or root-relative URL

The API validates every reference before uploading, stores the resolved URL, and
returns `400` for invalid/duplicate colour names, bad hex codes, unsafe URLs or
missing image references. Product cards (including the landing page) and the
product detail page show the swatches; clicking one swaps the displayed photo.

### `DELETE /api/admin/products/:id`

Returns `{ "success": true, "id": "..." }`. Cascades to `product_images`,
`cart_items` and `reviews`; `order_items` keep their row with `product_id` set
to null (the column is nullable for exactly this reason).

Order history is not touched. Every line snapshots the product at checkout
(`product_name`, `product_slug`, `product_sku`, `product_brand`,
`product_size`, `product_color`, `product_image_url`, alongside the `price` it
was charged, plus the full public detail block in `product_snapshot` — see
"Order line snapshots" below), so a deleted product still renders in the
customer's history, the admin order list and the admin user detail. Those items
come back with `products.deleted: true` and `products.id: null`, and the UI
labels them "no longer sold". Only the catalogue listing, its gallery and its
reviews are removed.

The photo on the line is the one the customer was shown, picked the same way the
product page picks it: the swatch photo of the colour they chose
(`selected_options.color`), otherwise the hero (`products.image_url`),
otherwise the first gallery photo, otherwise any colour photo. **Only that one
URL is snapshotted** — a line renders a single thumbnail, while the rest of the
gallery is catalogue merchandising. The fallbacks matter because `image_url` is
optional on create, so a product added with only gallery or colour photos still
has a picture to carry into the order.

Storage files are removed best-effort (the rows are gone either way), keeping
only the file an order line points at: `catalog.deleteProduct()` returns
`orderedLines` and `orderPhotoUrls` (the distinct `order_items.product_image_url`
values, read before `on delete set null` clears the reference), and the route
removes every other file the product uploaded. An ordered product therefore
still gets its hero and unused gallery photos cleaned up, and the single file its
order shows survives.

### `DELETE /api/admin/products/:id/images/:imageId`

Removes one `product_images` row and its Storage object. Returns
`{ "success": true, "id": "..." }`, `404` if it does not belong to that product.
The row is always removed, but the file is kept when an order line snapshotted
that exact photo URL at checkout (`catalog.deleteProductImage()` returns
`orderedLines`, counted on the URL after the delete) — the same rule as the
product delete above, so editing a gallery can never break a customer's order
thumbnail. The admin form only offers photos that are neither the primary row
nor the hero, so this is a direct-API-only path.

## Orders

### `GET /api/admin/orders`

All orders, newest first, each with `order_items` and the joined `products`.
Each item's product is the brief shape the list needs — `id`, `name`, `slug`
and `image_url` — not the whole product row. Every order also carries the
flattened delivery fields (`customer_name`, `delivery_line1`, `delivery_line2`,
`delivery_city`, `delivery_region`, `delivery_postal_code`, `delivery_country`,
`delivery_phone`) selected from `delivery_address` by `ORDER_ADDRESS_COLUMNS` in
`orders.js` — the same fragment the customer history and the write routes use,
so the panel never reads the jsonb itself. Optional `?status=` and `?limit=`.

### Order line snapshots

Every line is a self-contained record of what the customer bought, in two
layers, both written by `orders.createOrder()` at checkout:

- the **columns** the line needs to be named and priced — `product_name`,
  `product_slug`, `product_sku`, `product_brand`, `product_size`,
  `product_color`, `product_image_url`, `price` (the amount charged) and
  `selected_options` (the colour picked);
- **`product_snapshot`** — the whole public product page as it was, because the
  admin can fill in far more than those columns: `name`, `slug`, `sku`, `brand`,
  `category`, `short_description`, `description`, `material`, `size`, `color`,
  `pattern`, `care_instructions`, `image_url`, `thread_count`, `price`,
  `compare_at_price`, `currency` and the colour swatches
  (`color_variants: [{ name, hex, image_url }]`).

Only details the admin actually filled in are stored: a blank field is left out
of the object rather than written as `null`, so a product with a name and one
photo snapshots just those two. Nothing the storefront does not show is
included — no stock counters, no `is_active` / `is_featured` /
`show_on_homepage`, no reviews. `product_snapshot.price` is the catalogue price
the customer saw; the money the order is worth is still `order_items.price`.

The panel reads the snapshot, not the live product: `GET /api/admin/orders`
returns `product_snapshot` on every item, and the order list renders the name,
thumbnail and detail list (colour chosen first, then size, material, thread
count, pattern, SKU, category) from it — so renaming a product, changing its
specs, deleting a gallery photo or deleting the product outright never rewrites
an old order. Lines written before the column existed fall back to the joined
`products` row (see `frontend/src/lib/orderLine.ts`).

### `PUT /api/admin/orders/:id/status`

```json
{ "status": "shipped", "payment_status": "paid" }
```

`status` must be one of `pending`, `processing`, `shipped`, `delivered`,
`cancelled`. `payment_status` must be one of `pending`, `paid`, `failed`,
`refunded`. `notes` is free text. Anything else → `400`.

Moving an order **into** `cancelled` returns the units it reserved to
`products.stock_quantity` in the same transaction (`orders.setOrderStatus()` in
`orders.js`), exactly once and only when the order reserved stock in the first
place (`orders.stock_reserved`, set by `orders.createOrder()`).
Seeded/legacy orders are therefore never restocked, and re-cancelling or
un-cancelling an order never moves stock twice. The same restock path is used by
`orders.expireUnpaidOrders()` — the sweep that ends abandoned checkouts after
the payment window (`ORDER_PAYMENT_WINDOW_MINUTES`, default 120, floor 60).

Customers cannot call this route (`403`), and RLS blocks a direct
`PATCH /rest/v1/orders` from the order's own owner. Customers also cannot insert
orders directly: `INSERT` is revoked and the only write path is
`orders.createOrder()`. There are no database triggers or stored procedures any
more — every operation runs in the API inside one Postgres transaction.

## Users

Account listings come from `auth.users`, which is not exposed through
PostgREST. The API's own database role (`app_api`) cannot read that table or
even enter the `auth` schema, so both directions go through views owned by
`postgres`: `public.account_directory` for the read (email, role, confirmation,
`created_at`, `last_sign_in_at`) and the narrow updatable
`public.account_roles` (`id`, `email`, `raw_app_meta_data`) for role changes —
see `accounts.js` and `schema.sql`. Every route below is behind `requireAdmin`,
which checks the signed `app_metadata.role` claim before any query runs; both
views are revoked from `anon` and `authenticated`.

### `GET /api/admin/users`

All accounts, newest first, with optional `?search=` (case-insensitive
substring of email, first/last name, full name or phone; `%` and `_` are
matched literally). Each row has `id`, `email`, `role`, `email_confirmed`,
`created_at`, `last_sign_in_at`, `first_name`, `last_name`, `full_name`,
`phone`, `address`, `order_count` and `last_order_at`.

### `GET /api/admin/users/:id`

One account split into four keys:

```json
{
  "user": { "...": "same shape as a row above" },
  "profile": { "...": "profiles row, or null" },
  "orders": [{ "order_items": [{ "products": {} }] }],
  "reviews": [{ "products": {} }]
}
```

`orders` and `reviews` are newest first. `profiles`, `orders` and `reviews` are
read with the admin's own token so the admin RLS policies decide the rows; only
the auth columns come from the definer function. Unknown id → `404`, non-UUID →
`400`.

### `PUT /api/admin/users/:id`

Edits another account's profile — `first_name`, `last_name`, `full_name`
(legacy clients, split into first/surname), `phone`, `address` (`line1`,
`line2`, `city`, `region`, `postal_code`, `country`). Same parsing and limits as
`PUT /api/me` (`parseProfilePayload` in `server.js`); any other key such as
`role` or `email` is ignored, never written. The update runs as the admin
against the `profiles` RLS policies.

### `PUT /api/admin/users/:id/role`

```json
{ "role": "admin" }
```

`role` must be `customer` or `admin`, anything else → `400`. Setting your own
role to `customer` is rejected (`400`) so an admin cannot lock themselves out.
The role is written to `app_metadata.role` and only takes effect on the user's
next sign-in; an already-open session keeps the previous role until its token
expires.

## Delivery settings

Delivery fees and free-delivery thresholds are stored per currency in the
`store_settings` singleton row. Customers read them without a token for cart and
checkout totals; the same rules (`order-rules.js`: `deliveryFee`, `orderTotals`)
are what `cart.cartTotals()` and `orders.createOrder()` apply, and each order
snapshots its fee.

### `GET /api/delivery-settings`

Public. Returns the effective settings (`DEFAULT_DELIVERY_SETTINGS` if the row
has not been seeded):

```json
{
  "ngn_delivery_fee": 0,
  "ngn_free_delivery_threshold": null,
  "usd_delivery_fee": 9.99,
  "usd_free_delivery_threshold": 150
}
```

A null threshold means free delivery is never triggered for that currency.

### `GET /api/admin/delivery-settings`

Admin. Returns the same object for the admin editor.

### `PUT /api/admin/delivery-settings`

Admin. Partial update; only supplied fields change. Amounts must be finite,
non-negative numbers; send `null` (or an empty field in the UI) to clear a
free-delivery threshold. Returns the updated settings.

## Landing page

The public `GET /api/landing-content` route returns the singleton landing content
row, filling in defaults when a column is missing. It is readable without a
token so the storefront can render the hero, banner and section headings.

### `GET /api/admin/landing-content`

Returns the same complete content object for the admin editor.

### `PUT /api/admin/landing-content`

**Partial update**, `multipart/form-data`. Only supplied text fields change;
unknown keys are ignored. All text is trimmed and length-capped, and CTA links
must be an `http(s)`, `mailto` or `tel` URL, an anchor or a root-relative path
(`javascript:` is rejected with `400`). Line breaks in headings are preserved.

| Field | Type | Notes |
|---|---|---|
| `hero_media_type` | string | `video` (default) or `image` |
| `hero_eyebrow`, `hero_title`, `hero_description` | string | hero copy |
| `hero_primary_cta_label`, `hero_primary_cta_href` | string | empty label hides the button |
| `hero_secondary_cta_label`, `hero_secondary_cta_href` | string | empty label hides the button |
| `hero_video_url`, `hero_video_poster_url` | string | used when `hero_media_type = video` |
| `hero_image_url`, `hero_image_alt` | string | used when `hero_media_type = image` |
| `featured_heading`, `category_heading` | string | Best of Sale and Shop by Category titles |
| `banner_image_url`, `banner_image_alt`, `banner_eyebrow`, `banner_title`, `banner_description` | string | image banner |
| `video_heading`, `video_description`, `video_cta_label`, `video_cta_href`, `video_url`, `video_poster_url` | string | video call-to-action |
| `hero_image` | file | replaces `hero_image_url`, ≤ 4 MB |
| `hero_poster` | file | replaces `hero_video_poster_url`, ≤ 4 MB |
| `banner_image` | file | replaces `banner_image_url`, ≤ 4 MB |
| `video_poster` | file | replaces `video_poster_url`, ≤ 4 MB |

Uploaded files go to the existing public `product-images` bucket under
`landing-*` folders, using the same admin-only storage policies as products.

## Error format

Handlers log the real database error server-side and send `{ "error": "..." }`
with a safe message:

| Status | When |
|---|---|
| `400` | missing/invalid fields, invalid UUID, malformed JSON, unexpected upload field |
| `401` | no or invalid access token |
| `403` | valid token but not an admin |
| `404` | product / order / image / cart item not found |
| `409` | unique constraint (slug/SKU), or a stock/availability rule from `orders.createOrder()` |
| `413` | image over 4 MB, or request body over the parser limit |

## Known gaps

1. Online payment (Paystack hosted checkout) depends on `PAYSTACK_SECRET_KEY`
   (`DATABASE_URL` has been set on the API project since 2026-12-25); while the
   key is unset, `/api/orders/:id/pay` answers 503 and no order can be paid, so
   there is nothing to update here until it is set. Unpaid orders left behind by an
   abandoned checkout cancel themselves after `ORDER_PAYMENT_WINDOW_MINUTES`
   (default 120) and their stock is released; there is no admin button for that
   sweep — it runs on the next order/payment request and once a day through
   `GET /api/cron/expire-orders` (Vercel Cron, `0 3 * * *` UTC on the Hobby plan).
2. No bulk import / CSV upload.
3. Account deletion and password resets are not exposed in the panel — use the
   Supabase dashboard or `scripts/promote-admin.sh` for those.
4. Categories can be created from the product form but not renamed, reordered or
   deleted there yet: the list order is the `sort_order` column in
   `supabase/seed.sql`, and `categories_admin_update` / `categories_admin_delete`
   in `supabase/policies.sql` already allow an admin to change or remove a row
   (deleting a category leaves its products in place, uncategorised).
