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
  -- Nullable on purpose: order lines are a historical record, so deleting a
  -- product keeps the line and clears this reference (on delete set null).
  product_id uuid references public.products(id) on delete set null,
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

-- One cart row per product per signed-in user. POST /api/cart merges on this
-- key; the unique index makes a concurrent double-add impossible to turn into
-- duplicate rows.
create unique index if not exists idx_cart_items_user_product
  on public.cart_items (user_id, product_id)
  where user_id is not null;

-- Shipping is a flat fee, waived above the threshold. This is the one place to
-- change it: the quote endpoint and create_order both read it.
create or replace function public.order_shipping(p_subtotal numeric)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(p_subtotal, 0) >= 150 then 0::numeric
    else 9.99::numeric
  end
$$;

-- Single source of truth for order totals. Tax is 0 until a tax rule exists.
-- Consumers never pass totals in; they always come from here.
create or replace function public.order_totals(p_subtotal numeric)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'subtotal', round(coalesce(p_subtotal, 0), 2),
    'tax', 0,
    'shipping', public.order_shipping(p_subtotal),
    'total', round(coalesce(p_subtotal, 0) + public.order_shipping(p_subtotal), 2),
    'free_shipping_threshold', 150
  )
$$;

-- Creates an order, its line items, decrements stock and clears the caller's
-- cart in one transaction. SECURITY DEFINER on purpose: direct INSERT on
-- public.orders / public.order_items is revoked (see policies.sql), so this
-- function is the only write path. It derives the customer from auth.uid() and
-- ignores any client-supplied totals, status or payment_status.
create or replace function public.create_order(
  p_items jsonb,
  p_shipping_address jsonb,
  p_billing_address jsonb default null,
  p_email text default null,
  p_phone text default null,
  p_payment_method text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_quantity int;
  v_subtotal numeric := 0;
  v_totals jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_order public.orders%rowtype;
begin
  if v_user_id is null then
    raise exception 'A valid access token is required' using errcode = 'P0001';
  end if;

  if p_shipping_address is null or jsonb_typeof(p_shipping_address) <> 'object' then
    raise exception 'shipping_address is required' using errcode = 'P0001';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'items must be a non-empty array' using errcode = 'P0001';
  end if;

  v_email := coalesce(nullif(trim(p_email), ''), nullif(auth.jwt() ->> 'email', ''));
  if v_email is null then
    raise exception 'An email address is required' using errcode = 'P0001';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if (v_item ->> 'product_id') is null
       or (v_item ->> 'product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Every item needs a valid product_id' using errcode = 'P0001';
    end if;

    if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' then
      raise exception 'Item quantities must be positive integers' using errcode = 'P0001';
    end if;
    v_quantity := (v_item ->> 'quantity')::int;
    if v_quantity < 1 then
      raise exception 'Item quantities must be positive integers' using errcode = 'P0001';
    end if;

    -- Lock the row: two concurrent orders cannot both pass the stock check and
    -- oversell the same product.
    select * into v_product
      from public.products
     where id = (v_item ->> 'product_id')::uuid
       for update;

    if not found then
      raise exception 'Product % is unavailable', (v_item ->> 'product_id') using errcode = 'P0001';
    end if;
    if not v_product.is_active then
      raise exception '% is no longer available', v_product.name using errcode = 'P0001';
    end if;
    if v_product.stock_quantity <= 0 then
      raise exception '% is out of stock', v_product.name using errcode = 'P0001';
    end if;
    if v_quantity > v_product.stock_quantity then
      raise exception 'Only % of % left in stock', v_product.stock_quantity, v_product.name using errcode = 'P0001';
    end if;

    v_subtotal := v_subtotal + (v_product.price * v_quantity);
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id,
      'quantity', v_quantity,
      'price', v_product.price,
      'selected_options',
      case
        when jsonb_typeof(v_item -> 'selected_options') = 'object' then v_item -> 'selected_options'
        else '{}'::jsonb
      end
    );

    update public.products
       set stock_quantity = stock_quantity - v_quantity
     where id = v_product.id;
  end loop;

  v_totals := public.order_totals(v_subtotal);

  insert into public.orders (
    user_id, email, phone, status, payment_status,
    subtotal, tax, shipping, total,
    shipping_address, billing_address, payment_method, notes
  ) values (
    v_user_id,
    v_email,
    nullif(trim(p_phone), ''),
    'pending',
    'pending',
    (v_totals ->> 'subtotal')::numeric,
    (v_totals ->> 'tax')::numeric,
    (v_totals ->> 'shipping')::numeric,
    (v_totals ->> 'total')::numeric,
    p_shipping_address,
    coalesce(p_billing_address, p_shipping_address),
    nullif(trim(p_payment_method), ''),
    nullif(trim(p_notes), '')
  )
  returning * into v_order;

  insert into public.order_items (order_id, product_id, quantity, price, selected_options)
  select
    v_order.id,
    (line ->> 'product_id')::uuid,
    (line ->> 'quantity')::int,
    (line ->> 'price')::numeric,
    coalesce(line -> 'selected_options', '{}'::jsonb)
  from jsonb_array_elements(v_lines) as line;

  -- The whole cart is considered ordered and is cleared last, so a failure
  -- above leaves the customer's cart untouched.
  delete from public.cart_items where user_id = v_user_id;

  return to_jsonb(v_order);
end;
$$;

-- Reviews cannot self-award "verified purchase", and the display name always
-- comes from the reviewer's own profile. Enforced by trigger so it holds for
-- direct PostgREST writes too, not just the API.
create or replace function public.reviews_enforce_server_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if tg_op = 'UPDATE' and not public.is_admin() then
    new.product_id := old.product_id;
    new.user_id := old.user_id;
  end if;

  if new.user_id is not null then
    select p.full_name into v_name from public.profiles p where p.id = new.user_id;
    if v_name is not null and not public.is_admin() then
      new.reviewer_name := v_name;
    end if;

    new.verified_purchase := exists (
      select 1
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
       where oi.product_id = new.product_id
         and o.user_id = new.user_id
         and o.status = 'delivered'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_reviews_server_fields on public.reviews;
create trigger trg_reviews_server_fields
  before insert or update on public.reviews
  for each row execute function public.reviews_enforce_server_fields();
