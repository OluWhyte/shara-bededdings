-- Shara Beddings Supabase Schema
-- Run this in the Supabase SQL Editor

-- Profiles table extending auth.users
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  phone text,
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
  description text not null,
  short_description text,
  material text,
  thread_count int,
  size text not null,
  color text not null,
  pattern text,
  price decimal(10, 2) not null,
  compare_at_price decimal(10, 2),
  stock_quantity int not null default 0,
  low_stock_threshold int not null default 5,
  is_active boolean not null default true,
  is_featured boolean not null default false,
  care_instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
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
  subtotal decimal(10, 2) not null,
  tax decimal(10, 2) not null default 0,
  shipping decimal(10, 2) not null default 0,
  total decimal(10, 2) not null,
  shipping_address jsonb not null,
  billing_address jsonb not null,
  payment_method text,
  stripe_payment_id text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Order items (line items within each order)
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete set null,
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