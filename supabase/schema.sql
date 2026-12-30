-- AffordableComfort Supabase Schema
-- Run this in the Supabase SQL Editor
--
-- This file is DATA DEFINITIONS ONLY: tables, columns, constraints, indexes and
-- the one-time data backfills. There are no triggers and no stored procedures -
-- every operation (creating an order, reserving and restoring stock, the
-- payment state machine, the abandoned-checkout sweep, profile creation on
-- first sign-in, updated_at timestamps) is owned by the API service and runs in
-- a Postgres transaction there: see db.js, orders.js, payment-ops.js,
-- accounts.js, catalog.js, cart.js and reviews.js in the repository root.
-- The drop statements below remove the old trigger functions from databases
-- created before that change.

-- Profiles table extending auth.users
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  full_name text generated always as (
    trim(both ' ' from coalesce(first_name, '') || ' ' || coalesce(last_name, ''))
  ) stored,
  phone text,
  address jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Categories for beddings
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- Products / beddings items
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  category_id uuid references public.categories(id) on delete set null,
  brand text not null,
  sku text unique,
  description text,
  short_description text,
  material text,
  thread_count int,
  size text,
  color text,
  color_variants jsonb not null default '[]'::jsonb,
  pattern text,
  price decimal(10, 2) not null,
  currency text not null default 'NGN' check (currency in ('NGN', 'USD')),
  compare_at_price decimal(10, 2),
  stock_quantity int not null default 0,
  low_stock_threshold int not null default 5,
  is_active boolean not null default true,
  is_featured boolean not null default false,
  show_on_homepage boolean not null default true,
  care_instructions text,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Curated homepage carousel placements. A product can belong to more than one
-- section; "New arrivals" and the main product grid are automatic instead.
create table if not exists public.product_sections (
  product_id uuid not null references public.products(id) on delete cascade,
  section text not null check (section in ('best_of_sale', 'new_trending', 'shop_the_look')),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  primary key (product_id, section)
);

-- Product images/gallery
create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  url text not null,
  alt_text text,
  sort_order int not null default 0,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

-- Shopping cart items
create table if not exists public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  session_token text,
  product_id uuid not null references public.products(id) on delete cascade,
  quantity int not null default 1,
  selected_options jsonb default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Orders
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  email text not null,
  phone text,
  status text not null default 'pending' check (status in ('pending','processing','shipped','delivered','cancelled')),
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','failed','refunded')),
  currency text not null default 'NGN' check (currency in ('NGN', 'USD')),
  subtotal decimal(10, 2) not null,
  tax decimal(10, 2) not null default 0,
  delivery_fee decimal(10, 2) not null default 0,
  total decimal(10, 2) not null,
  delivery_address jsonb not null,
  billing_address jsonb not null,
  payment_method text,
  stripe_payment_id text,
  -- Paystack hosted checkout (see public.mark_order_paid() below). Every
  -- reference ever minted for this order is kept (newest last, capped at 20) so
  -- a payment that lands on an older reference still settles it.
  payment_references text[] not null default '{}',
  -- The one checkout that is currently open for this order: the newest
  -- reference, when it was minted and the Paystack page it points at. A second
  -- tab is sent back to this same checkout instead of being given a second
  -- payable reference. Cleared on paid / failed.
  payment_reference text,
  payment_started_at timestamptz,
  payment_checkout_url text,
  payment_channel text,
  payment_amount decimal(12, 2),
  payment_gateway_response text,
  paid_at timestamptz,
  -- True while this order is holding stock: orders.createOrder() decrements
  -- products.stock_quantity and sets this, and cancelling the order (admin
  -- status change or the abandoned-checkout sweep, both in orders.js) puts the
  -- stock back and clears it in the same transaction. Orders that never
  -- decremented stock (seed data, pre-Paystack orders) keep it false, so
  -- cancelling them cannot invent stock.
  stock_reserved boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Order items (line items within each order)
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  -- Nullable on purpose: order lines are a historical record, so deleting a
  -- product keeps the line and clears this reference (on delete set null).
  product_id uuid references public.products(id) on delete set null,
  -- What the product was when it was bought. The line is self-contained, like
  -- Shopify's line items: title, variant, sku, vendor and image are stored on
  -- the line "at time of order creation", so a product that is renamed, repriced
  -- or deleted later still renders correctly in order history and invoices.
  -- orders.createOrder() fills these in; attachOrderItems() falls back to them
  -- when product_id is null.
  product_name text,
  product_slug text,
  product_sku text,
  product_brand text,
  product_size text,
  product_color text,
  product_image_url text,
  -- The public product page frozen at checkout: name, category, specs (size,
  -- colour, material, thread count, pattern), description, care instructions,
  -- price the customer was shown, colour swatches and the photo the line
  -- renders. Only details that were filled in are stored - anything the admin
  -- left blank is absent rather than null. orders.lineProductSnapshot() builds
  -- it; the order pages read it, so editing or deleting the product later never
  -- rewrites an old order.
  product_snapshot jsonb,
  quantity int not null,
  price decimal(10, 2) not null,
  selected_options jsonb default '{}',
  created_at timestamptz not null default now()
);

-- Size guide for products
create table if not exists public.size_guide (
  id uuid primary key default gen_random_uuid(),
  product_category text not null,
  size_name text not null,
  dimensions_cm text not null,
  dimensions_inches text not null,
  guide_text text,
  created_at timestamptz not null default now()
);

-- Material info and care instructions
create table if not exists public.material_info (
  id uuid primary key default gen_random_uuid(),
  material_name text not null,
  care_instructions text not null,
  washing_temp_celsius int,
  drying_method text check (drying_method in ('tumble','line','dry_clean')),
  iron_temp_celsius int,
  special_care text,
  created_at timestamptz not null default now()
);

-- Product reviews and testimonials
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  rating int not null check (rating >= 1 and rating <= 5),
  title text,
  review_text text not null,
  verified_purchase boolean not null default false,
  created_at timestamptz not null default now()
);

-- Landing page content: one singleton row (id = 1) holding the editable copy
-- and media for the storefront home page. Publicly readable; admin-only writes
-- (see policies.sql).
create table if not exists public.landing_page_content (
  id smallint primary key default 1 check (id = 1),
  hero_media_type text not null default 'video' check (hero_media_type in ('video', 'image')),
  hero_eyebrow text not null default 'Bedding & Interiors',
  hero_title text not null default E'Sleep better,\nlive beautifully.',
  hero_description text not null default 'Premium Egyptian cotton sheets, duvets, pillows and towels — crafted to last a lifetime.',
  hero_primary_cta_label text not null default 'Shop the collection',
  hero_primary_cta_href text not null default '/#products',
  hero_secondary_cta_label text not null default 'Size guide',
  hero_secondary_cta_href text not null default '/size-guide',
  hero_video_url text not null default 'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359010/3.mp4',
  hero_video_poster_url text not null default 'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359010/3.jpg',
  hero_image_url text not null default 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=900&fit=crop',
  hero_image_alt text not null default 'AffordableComfort hero',
  featured_heading text not null default 'Best of Sale',
  banner_image_url text not null default 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=500&fit=crop',
  banner_image_alt text not null default 'AffordableComfort lifestyle',
  banner_eyebrow text not null default 'Bedding & interiors',
  banner_title text not null default 'Everything you need for a better night''s sleep.',
  banner_description text not null default 'Egyptian cotton sheet sets, duvets, pillows and towels — made to be washed and used for years.',
  category_heading text not null default 'Shop by Category',
  video_heading text not null default E'Wrap yourself in\nsomething beautiful.',
  video_description text not null default 'Discover our latest arrivals — from cloud-soft duvets to spa-quality towels.',
  video_cta_label text not null default 'Shop now',
  video_cta_href text not null default '/#products',
  video_url text not null default 'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359016/1.mp4',
  video_poster_url text not null default 'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359016/1.jpg',
  updated_at timestamptz not null default now()
);

insert into public.landing_page_content (id) values (1)
on conflict (id) do nothing;

-- Store-wide delivery settings: one singleton row (id = 1). A fee is kept per
-- currency because an order is always charged in the currency of its products.
-- The fee is public so the cart and checkout can quote it; only admins can write.
create table if not exists public.store_settings (
  id smallint primary key default 1 check (id = 1),
  ngn_delivery_fee decimal(10, 2) not null default 0 check (ngn_delivery_fee >= 0),
  ngn_free_delivery_threshold decimal(10, 2)
    check (ngn_free_delivery_threshold is null or ngn_free_delivery_threshold > 0),
  usd_delivery_fee decimal(10, 2) not null default 9.99 check (usd_delivery_fee >= 0),
  usd_free_delivery_threshold decimal(10, 2) default 150
    check (usd_free_delivery_threshold is null or usd_free_delivery_threshold > 0),
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id) values (1)
on conflict (id) do nothing;

-- ============================================================
-- Idempotent upgrades (safe to re-run on an existing database)
-- ============================================================

-- Primary image for the product card (single-image convenience column).
-- Full galleries still live in public.product_images.
alter table public.products add column if not exists image_url text;

-- Available colour swatches, each optionally tagged to a product photo:
-- [{"name":"White","hex":"#ffffff","image_url":"..."}]. Kept as JSONB because
-- the list is always read/written with its product and never queried alone.
alter table public.products add column if not exists color_variants jsonb not null default '[]'::jsonb;

-- Homepage visibility is separate from is_active: hiding a product from the
-- homepage keeps it active in categories, search-independent product pages and
-- the admin list.
alter table public.products add column if not exists show_on_homepage boolean not null default true;

-- Every product carries its own currency so admins can price items in Naira or
-- US Dollars. Existing rows are Naira. The API validates the same two codes
-- before writing; the database constraint is the final guard.
alter table public.products add column if not exists currency text not null default 'NGN';
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'products_currency_check'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_currency_check check (currency in ('NGN', 'USD'));
  end if;
end $$;

-- The product card and homepage only need name, price, photo and a short line,
-- so the deep product-page fields are optional. Older databases created
-- description/size/color NOT NULL, which forced admins to invent values (and
-- then showed an empty "Colour" row on the product page). Dropping the NOT NULL
-- lets a blank field stay blank; the storefront simply omits the label.
alter table public.products alter column description drop not null;
alter table public.products alter column size drop not null;
alter table public.products alter column color drop not null;

-- Storefront rebrand: the public name moved from "Shara Beddings & Interiors" to
-- AffordableComfort (affordablecomfort.ng). Existing rows still carry the old
-- brand on products and in the editable landing alt text, so rewrite them once.
-- The API, admin defaults and storefront copy already use the new name, and the
-- logo asset is intentionally untouched until the new artwork arrives.
alter table public.landing_page_content alter column hero_image_alt set default 'AffordableComfort hero';
alter table public.landing_page_content alter column banner_image_alt set default 'AffordableComfort lifestyle';
update public.products set brand = 'AffordableComfort' where brand = 'Shara';
update public.landing_page_content
  set hero_image_alt = 'AffordableComfort hero'
  where hero_image_alt = 'Shara Beddings hero';
update public.landing_page_content
  set banner_image_alt = 'AffordableComfort lifestyle'
  where banner_image_alt = 'Shara Beddings lifestyle';

-- Rename the legacy fee and address columns on existing databases so every
-- layer uses delivery naming. Fresh installs already have the new names above.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'shipping'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'delivery_fee'
  ) then
    alter table public.orders rename column shipping to delivery_fee;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'shipping_address'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'delivery_address'
  ) then
    alter table public.orders rename column shipping_address to delivery_address;
  end if;
end $$;

alter table public.orders add column if not exists delivery_fee decimal(10, 2) not null default 0;
alter table public.orders add column if not exists delivery_address jsonb;

-- An order is always in one currency. It is copied from the products at
-- checkout so historical order totals keep the currency they were charged in
-- even if an admin later changes a product's currency.
alter table public.orders add column if not exists currency text not null default 'NGN';
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_currency_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_currency_check check (currency in ('NGN', 'USD'));
  end if;
end $$;

-- Online payment (Paystack hosted checkout). A customer can open the checkout
-- more than once for the same order, so every reference ever minted is kept in
-- payment_references: a payment that lands on an older reference still settles
-- the order instead of being lost. The settlement columns are written only by
-- the API's settleOrderPaid() operation (payment-ops.js) and by admins.
-- stripe_payment_id stays from the original template and is unused.
alter table public.orders add column if not exists payment_references text[] not null default '{}';
alter table public.orders add column if not exists payment_reference text;
alter table public.orders add column if not exists payment_started_at timestamptz;
alter table public.orders add column if not exists payment_checkout_url text;
alter table public.orders add column if not exists payment_channel text;
alter table public.orders add column if not exists payment_amount decimal(12, 2);
alter table public.orders add column if not exists payment_gateway_response text;
alter table public.orders add column if not exists paid_at timestamptz;
alter table public.orders add column if not exists stock_reserved boolean not null default false;

-- Settling a payment looks an order up by reference
-- (`payment_references @> array[reference]`): this GIN index serves it.
create index if not exists idx_orders_payment_references
  on public.orders using gin (payment_references);

-- Stock restoration on cancel used to be the trg_orders_restore_stock trigger
-- (public.restore_stock_on_cancel()). It is now orders.setOrderStatus() /
-- orders.expireUnpaidOrders() in the API - see orders.js. Drop the trigger and
-- its function from databases created before that change.
drop trigger if exists trg_orders_restore_stock on public.orders;
drop function if exists public.restore_stock_on_cancel();

-- Default delivery address saved from the account page and pre-filled at
-- checkout. Same JSONB keys as orders.delivery_address: line1, line2, city,
-- region, postal_code, country. One address per customer is enough for the
-- current address-book UI; the API validates the object before writing.
alter table public.profiles add column if not exists address jsonb;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_address_object_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_address_object_check
      check (address is null or jsonb_typeof(address) = 'object');
  end if;
end $$;

-- Names are stored separately. full_name is a generated display column so
-- reads such as review reviewer names keep working without duplicate storage.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'first_name'
  ) then
    alter table public.profiles add column first_name text not null default '';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'last_name'
  ) then
    alter table public.profiles add column last_name text not null default '';
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'full_name' and is_generated = 'NEVER'
  ) then
    update public.profiles
    set first_name = split_part(trim(full_name), ' ', 1),
        last_name = trim(substr(
          trim(full_name),
          length(split_part(trim(full_name), ' ', 1)) + 1
        ))
    where coalesce(first_name, '') = '' and coalesce(last_name, '') = '';

    alter table public.profiles drop column full_name;
  end if;

  update public.profiles set first_name = '' where first_name is null;
  update public.profiles set last_name = '' where last_name is null;
  alter table public.profiles alter column first_name set default '';
  alter table public.profiles alter column first_name set not null;
  alter table public.profiles alter column last_name set default '';
  alter table public.profiles alter column last_name set not null;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'full_name'
  ) then
    alter table public.profiles add column full_name text generated always as (
      trim(both ' ' from coalesce(first_name, '') || ' ' || coalesce(last_name, ''))
    ) stored;
  end if;
end $$;

-- updated_at is written by the API on every UPDATE (there is no trigger any
-- more): accounts.updateProfile(), catalog.updateProduct(),
-- catalog.saveStoreSettings(), catalog.saveLandingContent(), cart.*, orders.*
-- and payment-ops.* all set `updated_at = now()` in the statement that changes
-- the row. Drop the old triggers and their function from databases created
-- before that change.
drop trigger if exists trg_profiles_updated_at on public.profiles;
drop trigger if exists trg_products_updated_at on public.products;
drop trigger if exists trg_cart_items_updated_at on public.cart_items;
drop trigger if exists trg_orders_updated_at on public.orders;
drop trigger if exists trg_landing_page_content_updated_at on public.landing_page_content;
drop trigger if exists trg_store_settings_updated_at on public.store_settings;
drop function if exists public.set_updated_at();

-- Every account has a profile row (public.profiles extends auth.users, and
-- cart_items.user_id / reviews.user_id / orders.user_id reference it). Supabase
-- Auth writes auth.users directly during signup and the API cannot hook that
-- with a trigger any more, so the row is created by accounts.ensureProfile() on
-- the user's first authenticated API call ("insert ... on conflict do nothing").
-- Drop the old trigger and function from databases created before that change;
-- the backfill below covers accounts that signed up while it was missing.
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

-- Backfill accounts created before the trigger existed.
insert into public.profiles (id, first_name, last_name)
select
  u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data->>'first_name'), ''),
    nullif(split_part(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), ' ', 1), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'customer'
  ),
  coalesce(
    nullif(trim(u.raw_user_meta_data->>'last_name'), ''),
    nullif(trim(substr(
      trim(coalesce(u.raw_user_meta_data->>'full_name', '')),
      length(split_part(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), ' ', 1)) + 1
    )), ''),
    ''
  )
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Indexes for the filters the API actually uses.
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_products_active_created on public.products (is_active, created_at desc);
create index if not exists idx_product_sections_section on public.product_sections (section);
create index if not exists idx_product_images_product on public.product_images (product_id);
create index if not exists idx_orders_user on public.orders (user_id);
create index if not exists idx_orders_created on public.orders (created_at desc);
create index if not exists idx_cart_items_user on public.cart_items (user_id);
create index if not exists idx_reviews_product on public.reviews (product_id);
create index if not exists idx_order_items_order on public.order_items (order_id);

-- Public storage bucket used by the admin product endpoints (server.js).
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = excluded.public;

-- ============================================================
-- Order integrity, pricing and atomic order creation
-- ============================================================

-- Deleting a product must keep the order line (the FK is ON DELETE SET NULL),
-- which requires the column to be nullable. Older databases created it NOT NULL,
-- which made deleting any ordered product fail with a not-null violation.
alter table public.order_items alter column product_id drop not null;

-- Databases created before the order line snapshots existed get the columns
-- here (create table if not exists does not add them), then the backfill fills
-- the snapshot from the product row while that row still exists. The predicate
-- is product_name because products.name is NOT NULL, so every line that can be
-- backfilled is, and re-running this file does no work the second time.
alter table public.order_items add column if not exists product_name text;
alter table public.order_items add column if not exists product_slug text;
alter table public.order_items add column if not exists product_sku text;
alter table public.order_items add column if not exists product_brand text;
alter table public.order_items add column if not exists product_size text;
alter table public.order_items add column if not exists product_color text;
alter table public.order_items add column if not exists product_image_url text;
alter table public.order_items add column if not exists product_snapshot jsonb;

update public.order_items oi
   set product_name = coalesce(oi.product_name, p.name),
       product_slug = coalesce(oi.product_slug, p.slug),
       product_sku = coalesce(oi.product_sku, p.sku),
       product_brand = coalesce(oi.product_brand, p.brand),
       product_size = coalesce(oi.product_size, p.size),
       product_color = coalesce(oi.product_color, p.color),
       product_image_url = coalesce(oi.product_image_url, p.image_url)
  from public.products p
 where p.id = oi.product_id
   and oi.product_name is null;

-- Lines written before product_snapshot existed get one built from the product
-- row, shaped exactly like orders.lineProductSnapshot(): the public product
-- page, with blank text fields and an empty swatch list left out
-- (jsonb_strip_nulls removes the nulls; nullif removes empty strings). Lines
-- whose product has already been deleted stay without a snapshot - their
-- columns still name, picture and price them.
update public.order_items oi
   set product_snapshot = jsonb_strip_nulls(jsonb_build_object(
         'name', nullif(btrim(p.name), ''),
         'slug', nullif(btrim(p.slug), ''),
         'sku', nullif(btrim(p.sku), ''),
         'brand', nullif(btrim(p.brand), ''),
         'category', nullif(btrim(c.name), ''),
         'short_description', nullif(btrim(p.short_description), ''),
         'description', nullif(btrim(p.description), ''),
         'material', nullif(btrim(p.material), ''),
         'size', nullif(btrim(p.size), ''),
         'color', nullif(btrim(p.color), ''),
         'pattern', nullif(btrim(p.pattern), ''),
         'care_instructions', nullif(btrim(p.care_instructions), ''),
         'image_url', coalesce(oi.product_image_url, p.image_url),
         'thread_count', p.thread_count,
         'price', p.price,
         'compare_at_price', p.compare_at_price,
         'currency', nullif(btrim(p.currency), ''),
         'color_variants', case
           when jsonb_typeof(p.color_variants) = 'array'
            and p.color_variants <> '[]'::jsonb then p.color_variants
         end
       ))
  from public.products p
  left join public.categories c on c.id = p.category_id
 where p.id = oi.product_id
   and oi.product_snapshot is null;

-- One cart row per product per signed-in user. POST /api/cart merges on this
-- key; the unique index makes a concurrent double-add impossible to turn into
-- duplicate rows.
create unique index if not exists idx_cart_items_user_product
  on public.cart_items (user_id, product_id)
  where user_id is not null;

-- ============================================================
-- Functions that moved into the API service
-- ============================================================
-- The pricing rules and every order/payment operation used to be SQL functions
-- in this file. They are now plain JavaScript in the API, each one a single
-- Postgres transaction: order-rules.js (delivery fee + order totals), orders.js
-- (createOrder, setOrderStatus + restock, expireUnpaidOrders) and payment-ops.js
-- (beginPayment, recordPaymentCheckout, settleOrderPaid, settleOrderFailed).
-- reviews.reviewer_name and reviews.verified_purchase are derived by
-- reviews.createReview() instead of the old trg_reviews_server_fields trigger.
-- The drop statements below remove the old objects from databases created
-- before that change; a fresh install has nothing to drop.

drop trigger if exists trg_reviews_server_fields on public.reviews;
drop function if exists public.reviews_enforce_server_fields();
drop function if exists public.create_order(jsonb, jsonb, jsonb, text, text, text, text);
drop function if exists public.order_totals(numeric, text);
drop function if exists public.order_totals(numeric);
drop function if exists public.order_delivery_fee(numeric, text);
drop function if exists public.order_shipping(numeric);
drop function if exists public.begin_payment(uuid);
drop function if exists public.mark_order_paid(text, bigint, text, text, text, timestamptz);
drop function if exists public.mark_payment_failed(text, text, text);
drop function if exists public.expire_unpaid_orders(int);
drop function if exists public.record_payment_checkout(uuid, text, text);

-- ============================================================
-- Account roles view (auth.users is owned by Supabase Auth)
-- ============================================================
-- Changing a customer's role writes auth.users.raw_app_meta_data, the claim
-- is_admin() reads. The API's app_api role cannot be granted UPDATE on
-- auth.users (the SQL editor's postgres role holds SELECT WITH GRANT OPTION
-- there, not UPDATE), so this narrow updatable view provides the one write the
-- admin panel needs. It is owned by postgres, and PostgreSQL checks the base
-- table against the VIEW OWNER's privileges - so app_api can update exactly
-- these columns through it, and nothing else in auth.users.
--
-- Views cannot carry RLS: the revoke below keeps this one off the public
-- PostgREST surface (anon / authenticated get no access at all). Only app_api
-- is granted select + update on it (policies.sql section 15).
create or replace view public.account_roles as
  select id, email::text as email, raw_app_meta_data from auth.users;

revoke all on public.account_roles from public, anon, authenticated;

-- ============================================================
-- Account directory view (the read side of auth.users)
-- ============================================================
-- The admin user list needs five read-only columns from auth.users (email,
-- role, confirmation state, created_at, last_sign_in_at). app_api cannot read
-- that table directly, for two reasons:
--
--   * PostgreSQL checks USAGE on the schema before any table privilege, and the
--     auth schema belongs to supabase_admin. The SQL editor's postgres role has
--     USAGE but no grant option there, so `grant usage on schema auth` is a
--     silent no-op ("no privileges were granted") and the table-level
--     `grant select on auth.users` app_api holds is unreachable - a direct read
--     fails with 42501 permission denied for schema auth.
--   * RLS is enabled on auth.users with no policy for app_api.
--
-- A view owned by postgres sidesteps both: it runs with the owner's privileges
-- (postgres has USAGE on auth and BYPASSRLS), and it exposes only the columns
-- below - no raw_app_meta_data, no encrypted_password. Like account_roles it
-- is revoked from public/anon/authenticated so it never reaches PostgREST;
-- only app_api is granted select on it (policies.sql section 15).
create or replace view public.account_directory as
  select
    u.id,
    u.email::text as email,
    coalesce(nullif(u.raw_app_meta_data ->> 'role', ''), 'customer') as role,
    (u.email_confirmed_at is not null) as email_confirmed,
    u.created_at,
    u.last_sign_in_at
  from auth.users u;

revoke all on public.account_directory from public, anon, authenticated;
