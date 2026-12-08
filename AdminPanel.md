# Admin Panel — API Reference

The admin functionality currently lives entirely in the API (`server.js`). There
is no admin UI yet.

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
only). Optional `?search=` matches `name` or `sku`.

### `POST /api/admin/products`

`multipart/form-data`. The optional `image` file is uploaded to the
`product-images` Supabase Storage bucket and its public URL is saved to
`products.image_url`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | |
| `slug` | string | yes | unique; also used in the image filename |
| `category_id` | uuid | no | from `GET /api/categories` |
| `brand` | string | yes | |
| `sku` | string | no | unique when present |
| `description` | string | yes | |
| `short_description` | string | no | |
| `material` | string | no | |
| `thread_count` | int | no | |
| `size` | string | yes | |
| `color` | string | yes | |
| `pattern` | string | no | |
| `price` | number | yes | |
| `compare_at_price` | number | no | |
| `stock_quantity` | int | no | defaults to `0` |
| `low_stock_threshold` | int | no | defaults to the column value |
| `is_active` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `is_featured` | boolean | no | accepts `true`/`false` or `"true"`/`"false"` |
| `care_instructions` | string | no | |
| `image` | file | no | ≤ 4 MB (Vercel caps the request body at 4.5 MB), held in memory then streamed to Storage |

```bash
TOKEN='<admin access token>'

curl -X POST http://localhost:3000/api/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -F 'name=Egyptian Cotton Sheet Set' \
  -F 'slug=egyptian-cotton-sheet-set' \
  -F 'brand=Shara' \
  -F 'description=400 thread count sateen weave.' \
  -F 'size=Queen' \
  -F 'color=White' \
  -F 'price=45000' \
  -F 'stock_quantity=20' \
  -F 'low_stock_threshold=5' \
  -F 'is_active=true' \
  -F 'image=@/path/to/sheet.jpg'
```

Returns `201` with the created product row.

### `PUT /api/admin/products/:id`

**Partial update.** Only the keys present in the request body are written, so
`{ "price": 139.99 }` changes the price and leaves every other column intact.
Unknown keys are ignored. Sending `image` replaces `image_url`.

Returns the updated row, or `404` if the id does not exist.

### `DELETE /api/admin/products/:id`

Returns `{ "success": true, "id": "..." }`. Cascades to `product_images`,
`cart_items` and `reviews`; `order_items` keep their row with `product_id` set
to null.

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
`PATCH /rest/v1/orders` from the order's own owner.

## Known issues to fix

1. The single-image column `products.image_url` is written, but the
   `product_images` gallery table is never populated by the API.
2. Order creation is not wrapped in a transaction and stock is not decremented
   (see [SUPABASE_SETUP.md](./SUPABASE_SETUP.md#open-items-not-yet-done)).
3. There is no admin UI yet — this file is the API contract for building one.
