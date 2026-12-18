-- AffordableComfort Supabase Schema
-- Run this in the Supabase SQL Editor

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

drop trigger if exists trg_landing_page_content_updated_at on public.landing_page_content;
create trigger trg_landing_page_content_updated_at before update on public.landing_page_content
  for each row execute function public.set_updated_at();

drop trigger if exists trg_store_settings_updated_at on public.store_settings;
create trigger trg_store_settings_updated_at before update on public.store_settings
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
declare
  v_first text;
  v_last text;
  v_full text;
begin
  v_full := trim(coalesce(new.raw_user_meta_data->>'full_name', ''));
  v_first := coalesce(
    nullif(trim(new.raw_user_meta_data->>'first_name'), ''),
    nullif(split_part(v_full, ' ', 1), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'customer'
  );
  v_last := coalesce(
    nullif(trim(new.raw_user_meta_data->>'last_name'), ''),
    nullif(trim(substr(v_full, length(split_part(v_full, ' ', 1)) + 1)), ''),
    ''
  );

  insert into public.profiles (id, first_name, last_name)
  values (new.id, v_first, v_last)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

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

-- One cart row per product per signed-in user. POST /api/cart merges on this
-- key; the unique index makes a concurrent double-add impossible to turn into
-- duplicate rows.
create unique index if not exists idx_cart_items_user_product
  on public.cart_items (user_id, product_id)
  where user_id is not null;

-- Replace older fee functions and the order RPC. PostgreSQL cannot rename an
-- input parameter in place, and the old one-argument quote would clash with the
-- currency-aware version below. policies.sql re-applies the execute grants.
drop function if exists public.create_order(jsonb, jsonb, jsonb, text, text, text, text);
drop function if exists public.order_totals(numeric);
drop function if exists public.order_shipping(numeric);

-- The delivery fee is a flat fee per currency, waived once the subtotal reaches
-- that currency's optional threshold. It is editable at /admin/delivery and
-- stored in public.store_settings, so this is the only place the fee is quoted.
create or replace function public.order_delivery_fee(
  p_subtotal numeric,
  p_currency text default 'NGN'
)
returns numeric
language sql
stable
as $$
  select case
    when lower(coalesce(nullif(trim(p_currency), ''), 'NGN')) = 'usd' then
      case
        when s.usd_free_delivery_threshold is not null
          and coalesce(p_subtotal, 0) >= s.usd_free_delivery_threshold then 0::numeric
        else coalesce(s.usd_delivery_fee, 0)
      end
    else
      case
        when s.ngn_free_delivery_threshold is not null
          and coalesce(p_subtotal, 0) >= s.ngn_free_delivery_threshold then 0::numeric
        else coalesce(s.ngn_delivery_fee, 0)
      end
  end
  from (select 1) as _
  left join public.store_settings s on s.id = 1
$$;

-- Single source of truth for order totals. Tax is 0 until a tax rule exists.
-- Consumers never pass totals in; they always come from here.
create or replace function public.order_totals(
  p_subtotal numeric,
  p_currency text default 'NGN'
)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'subtotal', round(coalesce(p_subtotal, 0), 2),
    'tax', 0,
    'delivery_fee', public.order_delivery_fee(p_subtotal, p_currency),
    'total', round(coalesce(p_subtotal, 0) + public.order_delivery_fee(p_subtotal, p_currency), 2),
    'free_delivery_threshold',
    case
      when lower(coalesce(nullif(trim(p_currency), ''), 'NGN')) = 'usd'
        then s.usd_free_delivery_threshold
      else s.ngn_free_delivery_threshold
    end
  )
  from (select 1) as _
  left join public.store_settings s on s.id = 1
$$;

-- Creates an order, its line items, decrements stock and clears the caller's
-- cart in one transaction. SECURITY DEFINER on purpose: direct INSERT on
-- public.orders / public.order_items is revoked (see policies.sql), so this
-- function is the only write path. It derives the customer from auth.uid() and
-- ignores any client-supplied totals, status or payment_status.
create or replace function public.create_order(
  p_items jsonb,
  p_delivery_address jsonb,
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
  v_currency text;
  v_product_currency text;
  v_subtotal numeric := 0;
  v_totals jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_order public.orders%rowtype;
begin
  if v_user_id is null then
    raise exception 'A valid access token is required' using errcode = 'P0001';
  end if;

  if p_delivery_address is null or jsonb_typeof(p_delivery_address) <> 'object' then
    raise exception 'delivery_address is required' using errcode = 'P0001';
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

    -- An order has one currency. Mixing Naira and Dollar lines would make the
    -- numeric subtotal meaningless, so reject it inside the transaction even if
    -- a product's currency changed while it sat in someone's cart.
    v_product_currency := coalesce(nullif(trim(v_product.currency), ''), 'NGN');
    if v_currency is null then
      v_currency := v_product_currency;
    elsif v_currency <> v_product_currency then
      raise exception 'All items in one order must use the same currency' using errcode = 'P0001';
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

  v_totals := public.order_totals(v_subtotal, v_currency);

  insert into public.orders (
    user_id, email, phone, status, payment_status, currency,
    subtotal, tax, delivery_fee, total,
    delivery_address, billing_address, payment_method, notes
  ) values (
    v_user_id,
    v_email,
    nullif(trim(p_phone), ''),
    'pending',
    'pending',
    coalesce(v_currency, 'NGN'),
    (v_totals ->> 'subtotal')::numeric,
    (v_totals ->> 'tax')::numeric,
    (v_totals ->> 'delivery_fee')::numeric,
    (v_totals ->> 'total')::numeric,
    p_delivery_address,
    coalesce(p_billing_address, p_delivery_address),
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
