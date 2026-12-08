# Admin Panel — API Reference

The admin functionality currently lives entirely in the API (`server.js`). There
is no admin UI yet.

> ⚠️ **No authentication.** Every route below is public. Anyone who knows the URL
> can create, edit or delete products and change order status. Add an auth
> middleware (API key header or Supabase JWT check) before deploying.

## Products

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
| `stock_quantity` | int | yes | |
| `low_stock_threshold` | int | yes | |
| `is_active` | `"true"`/`"false"` | no | string, converted to boolean |
| `is_featured` | `"true"`/`"false"` | no | string, converted to boolean |
| `care_instructions` | string | no | |
| `image` | file | no | jpeg/png, held in memory then streamed to Storage |

```bash
curl -X POST http://localhost:3000/api/admin/products \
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

Returns `{ "success": true, "product": { ... } }`.

### `PUT /api/admin/products/:id`

Same fields, all optional, but **it is a full replace, not a partial update** —
any omitted field is written as `null` (or `NaN` for the numeric ones). Always
send the complete product. Sending `image` replaces `image_url`.

### `DELETE /api/admin/products/:id`

Returns `{ "success": true }`. Cascades to `product_images`, `cart_items` and
`reviews`; `order_items` keep their row with `product_id` set to null.

## Orders

### `GET /api/admin/orders`

All orders, newest first, each with `order_items` and the joined `products`.

### `PUT /api/admin/orders/:id`

```json
{ "status": "shipped", "payment_status": "paid" }
```

`status` must be one of `pending`, `processing`, `shipped`, `delivered`,
`cancelled`. `payment_status` must be one of `pending`, `paid`, `failed`,
`refunded`.

## Known issues to fix

1. **No auth** on any admin route.
2. `PUT` overwrites omitted fields with `null` — convert to a whitelist of keys
   actually present in `req.body`.
3. The single-image column `products.image_url` is written, but the
   `product_images` gallery table is never populated by the API.
4. `POST /api/cart` looks up existing items by `product_id` only, ignoring
   `user_id`, so different users' carts can merge.
