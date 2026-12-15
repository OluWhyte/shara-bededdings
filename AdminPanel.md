# Admin Panel — UI and API Reference

The admin functionality has two layers:

- **UI:** the admin panel, separate from the storefront header, usable when signed
  in as an admin (see [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#creating-an-admin)):
  - **`/login`** — customer sign-in (customers only; admins are redirected to the
    dashboard after signing in).
  - **`/admin/login`** — dedicated admin sign-in on a dark staff-only screen. A
    non-admin account is rejected and signed straight back out.
  - **`/admin/dashboard`** — overview: product/order/low-stock/paid-revenue
    stats, recent orders, quick actions. All signed-in admin pages share the
    dark admin header (admin badge, storefront link, account email, sign out)
    and a side navigation (`Overview`, `Products`, `Orders`).
  - **`/admin/products`** — product create / edit / delete, hero and gallery
    photo uploads, gallery photo removal.
  - **`/admin/orders`** — order status and payment status updates.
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

## Products

### `GET /api/admin/products`

All products **including inactive ones** (the public `/api/products` shows active
only), each with `categories` and `product_images`. Optional `?search=` matches
`name` or `sku`; filter punctuation is stripped and quoted, so searches with
commas or parentheses return results instead of a 500.

### `POST /api/admin/products`

`multipart/form-data`. Uploaded files go to the `product-images` Supabase Storage
bucket with the admin's own JWT and are recorded in `product_images`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | |
| `slug` | string | yes | unique; also used in the image path |
| `category_id` | uuid | no | from `GET /api/categories`; empty clears it |
| `brand` | string | yes | |
| `sku` | string | no | unique when present |
| `description` | string | yes | |
| `short_description` | string | no | |
| `material` | string | no | |
| `thread_count` | int | no | |
| `size` | string | yes | |
| `color` | string | yes | |
| `pattern` | string | no | |
| `price` | number | yes | ≥ 0 |
| `compare_at_price` | number | no | ≥ 0 |
| `stock_quantity` | int | no | defaults to `0` |
| `low_stock_threshold` | int | no | defaults to the column value |
| `is_active` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `is_featured` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `care_instructions` | string | no | |
| `image` | file | no | hero photo, ≤ 4 MB. Saved to `products.image_url` and mirrored into `product_images` as `is_primary = true` |
| `images` | files | no | up to 6 gallery photos appended to `product_images` |

```bash
TOKEN='<admin access token>'

curl -X POST http://localhost:3001/api/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -F 'name=Egyptian Cotton Sheet Set' \
  -F 'slug=egyptian-cotton-sheet-set' \
  -F 'brand=Shara' \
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

Returns `201` with the product row plus `categories` and `product_images`.

### `PUT /api/admin/products/:id`

**Partial update.** Only the keys present in the request body are written, so
`{ "price": 139.99 }` changes the price and leaves every other column intact.
Unknown keys are ignored. A new `image` replaces `image_url` and the primary
`product_images` row; `images` are appended to the gallery.

Returns the updated row with `product_images`, `404` if the id does not exist,
`409` if the new slug/SKU collides with another product.

### `DELETE /api/admin/products/:id`

Returns `{ "success": true, "id": "..." }`. Cascades to `product_images`,
`cart_items` and `reviews`; `order_items` keep their row with `product_id` set
to null (the column is nullable for exactly this reason). Storage files for the
product are removed best-effort.

### `DELETE /api/admin/products/:id/images/:imageId`

Removes one `product_images` row and its Storage object. Returns
`{ "success": true, "id": "..." }`, `404` if it does not belong to that product.

## Orders

### `GET /api/admin/orders`

All orders, newest first, each with `order_items` and the joined `products`.
Optional `?status=` and `?limit=`.

### `PUT /api/admin/orders/:id/status`

```json
{ "status": "shipped", "payment_status": "paid" }
```

`status` must be one of `pending`, `processing`, `shipped`, `delivered`,
`cancelled`. `payment_status` must be one of `pending`, `paid`, `failed`,
`refunded`. `notes` is free text. Anything else → `400`.

Customers cannot call this route (`403`), and RLS blocks a direct
`PATCH /rest/v1/orders` from the order's own owner. Customers also cannot insert
orders directly: `INSERT` is revoked and the only write path is
`public.create_order()`.

## Error format

Handlers log the real database error server-side and send `{ "error": "..." }`
with a safe message:

| Status | When |
|---|---|
| `400` | missing/invalid fields, invalid UUID, malformed JSON, unexpected upload field |
| `401` | no or invalid access token |
| `403` | valid token but not an admin |
| `404` | product / order / image / cart item not found |
| `409` | unique constraint (slug/SKU), or a stock/availability rule from `create_order()` |
| `413` | image over 4 MB, or request body over the parser limit |

## Known gaps

1. No payment provider is wired up; orders are created with
   `payment_status = 'pending'` and updated here.
2. No admin user management in the UI (promote with `scripts/promote-admin.sh`).
3. No bulk import / CSV upload.
