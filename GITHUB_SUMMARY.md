# AffordableComfort - Repository Summary

## Repository

- **URL:** https://github.com/OluWhyte/shara-bededdings  
- **Branch:** main  
- **Stack:** Express API (Vercel serverless via `api/index.js`) · Supabase Postgres + Auth + Storage · Next.js 16 Pages Router frontend (TypeScript, Tailwind v4)

## Architecture

```
Next.js storefront (frontend/)  ──Bearer JWT──▶  Express API (server.js)
                                                     │  caller-scoped Supabase client
                                                     ▼
                                       Supabase Postgres (RLS) + Auth + Storage
```

The API holds no service-role key: every request runs as the caller's JWT and RLS
decides every row. The single write path into `orders`/`order_items` is the
`security definer` SQL function `public.create_order()`, which prices lines from
`products`, locks and decrements stock and clears the cart in one transaction.

## Current state (2026-12-15)

- Database schema, seed data and RLS policies applied to project
  `dlnnvvnotebhcnhsnqxh`; `create_order`, `order_totals`, review trigger, cart
  unique index and the nullable `order_items.product_id` are live.
- 25 API endpoints: public catalogue + search, signed-in profile/cart/totals/
  orders/reviews, admin products (with `image` + `images` gallery uploads) and
  orders.
- Admin user directory: `/admin/users` searches every account (email, name,
  phone), opens one account's profile editor, order history and reviews, and
  promotes/demotes `customer` ↔ `admin`. Backed by
  `GET/PUT /api/admin/users…` and the `security definer` helpers
  `public.admin_list_users()` / `public.admin_set_user_role()`, which are the
  only path to `auth.users` because the API holds no service-role key.
- Storefront pages: `/`, `/product/[slug]`, `/cart`, `/checkout`, `/orders`,
  `/account`, `/login`, `/signup`, `/verify-email`, `/forgot-password`,
  `/reset-password`, `/admin`, `/admin/login`, `/size-guide`, `/care`.
- Customer/admin auth is email + password with **6-digit OTP** verification and
  password recovery (no email links). `?next=` carries `/cart`, `/checkout` or
  `/account` through login → signup → verify; with no destination the flow ends on
  `/account?welcome=1` (welcome panel + "Start shopping"), and a product tapped
  while signed out is parked in `sessionStorage` and added to the new account's
  cart as soon as the session starts.
- Signup asks for first name and surname separately (stored in
  `profiles.first_name` / `last_name`; `full_name` is generated) and uses one
  password field with a reveal/hide eye.
- The account address book persists one default delivery address on
  `profiles.address` (JSONB via `PUT /api/me`). Checkout pre-fills it, leaves
  every field editable for that order, and can save checkout edits back to the
  address book by default.
- `supabase/config.toml` enables confirmations and `otp_length = 6`; the OTP email
  templates in `supabase/templates/` are applied to the live project with
  `supabase config push` (Resend SMTP).
- `npm test` covers API helpers (UUID, search sanitising, product payload
  parsing, storage path parsing) and SQL invariants; `npm run typecheck` and
  `npm run build` in `frontend/` pass.
- Dev placeholders: four `DEV-` products from `supabase/seed-dev-products.sql`
  and `dev.*@shara-beddings.dev` throwaway accounts.

## Next steps

1. Payment provider (Stripe Checkout + webhook) — orders currently start `pending`.
2. Replace `DEV-` products with real stock and photos via `/admin`.
3. Deploy API (repo root) and storefront (`frontend/`) to Vercel.
4. Email notifications and SSR/ISR for SEO.
5. Remove the `dev.*` test accounts, then configure custom SMTP and install the
   OTP templates from `supabase/templates/` (signup/recovery are OTP-only; the
   built-in sender sends links to team members only).

See [README.md](./README.md), [AdminPanel.md](./AdminPanel.md) and
[SUPABASE_SETUP.md](./SUPABASE_SETUP.md) for details.
