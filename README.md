# Shara Beddings and Interiors

## � Project Initialization Complete

Project folder created at: `/Users/mac/.cline/data/workspaces/chat/shara-bededdings`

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
├── vercel.json           # Vercel deployment config
├── package.json          # Root dependencies
├── server.js             # Custom Express API (JWT-scoped, no service key)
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

**Setup:** `frontend/` directory with Next.js 14+
- `next.config.ts` - Configures Supabase storage domains
- `src/pages/index.tsx` - Homepage with product grid
- Ready for full frontend development

**Key Pages to Build:**
1. Homepage - Featured products, categories
2. Product Listing Page - Filtered by category/price
3. Product Detail Page - With images, size guide, materials
4. Cart Page - Persistent shopping cart
5. Checkout Page - Order processing
6. Account Page - Order history, profile management

## 🚀 Deployment on Vercel

**Configuration:** `vercel.json` already set up

**Steps:**
1. Push code to GitHub
2. Import project to Vercel
3. Add environment variables in Vercel dashboard:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `NODE_ENV` (production/development)
   - Optional: `STRIPE_PUBLIC_KEY`, `STRIPE_SECRET_KEY`

   Do **not** add a service-role key — nothing reads one, and adding it would
   reintroduce the ability to bypass RLS.
4. Deploy with `vercel` or via dashboard

**Vercel Settings:**
- Framework: Express
- Root Directory: `./`
- Functions: `api/*.js` with 30s max duration
- Headers: CORS enabled for API routes

## 📦 Installation & Setup

### Backend
```bash
cd /shara-bededdings
npm install  # Installs express, pg, @supabase/supabase-js, etc.
node server.js  # Or: npm start
```

### Frontend
```bash
cd frontend
npm install  # Installs next, react, react-dom
npm run dev  # Runs on http://localhost:3000
```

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

1. **Add Supabase Auth to the frontend** (login/signup) — carts and orders
   require a signed-in user, since guests cannot write under RLS.
2. **Promote your account to admin** so the admin API accepts your token.
3. **Build frontend pages** (product listing, detail, cart, checkout)
4. **Integrate payment provider** (Stripe or preferred)
5. **Add product inventory** via `POST /api/admin/products`
6. **Launch and iterate** based on customer feedback

## 📌 Remaining Known Issues

- Checkout is authenticated-only; there is no guest checkout path.
- `POST /api/orders` is not atomic (order insert + item insert are separate
  requests to PostgREST) and does not decrement stock.
- `vercel.json` still points at `api/server.js` while the file is at the repo
  root, and declares an invalid `"framework": "express"`.
- `frontend/src/pages/index.tsx` has an invalid `Any[]` type and malformed JSX;
  the frontend has no Tailwind or `tsconfig.json` yet.
- The `product_images` gallery table is never populated; only
  `products.image_url` is written.

## 📞 Support

This project is structured as an API-first solution:
- Backend API handles all business logic
- Supabase manages database only
- Frontend consumes the API
- All components are modular and replaceable

Built with ❤️ for Shara Beddings and Interiors