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
├── .env.example          # Environment variables template
├── README.md             # This file
├── vercel.json           # Vercel deployment config
├── package.json          # Root dependencies
├── server.js             # Custom Express API
├── supabase/
│   └── schema.sql        # Complete database schema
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
- Full RLS-ready structure
- Category-based product filtering
- Size guide and material care data
- Review system with verified purchase tracking
- JSON columns for flexible options (selected_options)

## 🔧 Custom Backend API (server.js)

**13 API Endpoints:**

| Endpoint | Description |
|----------|-------------|
| `GET /api/health` | Health check |
| `GET /api/categories` | List all product categories |
| `GET /api/products` | Product list with filters (category, search, active) |
| `GET /api/products/:slug` | Product detail with images |
| `GET /api/cart` | View cart (user/session-based) |
| `POST /api/cart` | Add item to cart |
| `DELETE /api/cart/:item_id` | Remove item from cart |
| `POST /api/orders` | Create new order |
| `GET /api/orders/:userId` | User's order history |
| `GET /api/products/:productId/reviews` | Product reviews |
| `POST /api/reviews` | Submit a review |
| `GET /api/size-guide` | Size specifications |
| `GET /api/material-info` | Care instructions by material |

**Admin endpoints** (see `AdminPanel.md`):

| Endpoint | Description |
|----------|-------------|
| `POST /api/admin/products` | Create product, multipart, optional `image` file → Storage |
| `PUT /api/admin/products/:id` | Update product, optional new `image` |
| `DELETE /api/admin/products/:id` | Delete product |
| `GET /api/admin/orders` | All orders with items + product details |
| `PUT /api/admin/orders/:id` | Update `status` / `payment_status` |

> ⚠️ `/api/admin/*` is currently unauthenticated. Add an auth middleware before
> exposing this API publicly.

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
   - `SUPABASE_ANON_KEY`
   - `NODE_ENV` (production/development)
   - Optional: `STRIPE_PUBLIC_KEY`, `STRIPE_SECRET_KEY`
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
1. Create project at supabase.com
2. Run `supabase/schema.sql` in SQL Editor
3. Get anon key from Project Settings > API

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

1. **Set up Supabase project** and run the schema SQL
2. **Configure environment variables** in `.env` and Vercel
3. **Build frontend pages** (product listing, detail, cart, checkout)
4. **Integrate payment provider** (Stripe or preferred)
5. **Add product inventory** to Supabase dashboard
6. **Launch and iterate** based on customer feedback

## 📞 Support

This project is structured as an API-first solution:
- Backend API handles all business logic
- Supabase manages database only
- Frontend consumes the API
- All components are modular and replaceable

Built with ❤️ for Shara Beddings and Interiors