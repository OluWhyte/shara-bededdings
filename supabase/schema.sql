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
  image_url text,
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

-- ============================================================
-- Idempotent upgrades (safe to re-run on an existing database)
-- ============================================================

-- Primary image for the product card (single-image convenience column).
-- Full galleries still live in public.product_images.
alter table public.products add column if not exists image_url text;

-- Auto-maintain updated_at instead of relying on the client.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_cart_items_updated_at on public.cart_items;
create trigger trg_cart_items_updated_at before update on public.cart_items
  for each row execute function public.set_updated_at();

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

-- Every signup gets a profile row. public.profiles extends auth.users, and both
-- cart_items.user_id and reviews.user_id reference it, so without this trigger a
-- freshly signed-up customer has no profile and every cart insert fails with a
-- foreign key violation.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'customer'
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill accounts created before the trigger existed.
insert into public.profiles (id, full_name)
select
  u.id,
  coalesce(
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'customer'
  )
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Indexes for the filters the API actually uses.
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_products_active_created on public.products (is_active, created_at desc);
create index if not exists idx_product_images_product on public.product_images (product_id);
create index if not exists idx_orders_user on public.orders (user_id);
create index if not exists idx_orders_created on public.orders (created_at desc);
create index if not exists idx_cart_items_user on public.cart_items (user_id);
create index if not exists idx_reviews_product on public.reviews (product_id);

-- Public storage bucket used by the admin product endpoints (server.js).
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = excluded.public;
