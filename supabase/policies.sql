-- AffordableComfort - Row Level Security policies
-- ---------------------------------------------------------------------------
-- Security model
--   anon            read-only public catalogue (storefront, no login)
--   authenticated   USER privilege: own cart, own orders, own reviews, own
--                   profile. Cannot touch catalogue or other users' rows.
--                   Public catalogue reads include the store delivery fee.
--   admin           ADMIN privilege: full write on the catalogue and orders.
--                   Identified by the signed JWT claim app_metadata.role.
--   app_api         The API service's own login role (supabase/api_role.sql).
--                   The Express API owns every operation and runs it in one
--                   Postgres transaction over DATABASE_URL (db.js); this role
--                   is what that connection authenticates as. See section 16.
--
-- Two rules make the public surface airtight:
--   1. No service_role key exists anywhere. The publishable key the storefront
--      holds only ever reaches the anon and authenticated policies below.
--   2. is_admin() reads auth.jwt(), not a table. A SECURITY DEFINER lookup on
--      profiles would recurse (policies on profiles -> select profiles) and
--      would be an RLS bypass. The JWT claim is signed by Supabase Auth, so a
--      user cannot forge or self-assign it.
--
-- There are no triggers and no stored procedures in this database: business
-- logic lives in the API service (see schema.sql's header and db.js).
--
-- Idempotent: safe to re-run.
-- ---------------------------------------------------------------------------

-- Admin check, derived from the signed JWT only -----------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- Denormalised reviewer name so public review reads never touch profiles ----
alter table public.reviews add column if not exists reviewer_name text;

-- 1. profiles ---------------------------------------------------------------
-- Owner-only. No anon access at all, so customer names/phones are never
-- enumerable from the storefront.
alter table public.profiles enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles
  for delete to authenticated
  using (public.is_admin());

-- 2. categories -------------------------------------------------------------
alter table public.categories enable row level security;

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories
  for select to anon, authenticated
  using (true);

drop policy if exists categories_admin_insert on public.categories;
create policy categories_admin_insert on public.categories
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists categories_admin_update on public.categories;
create policy categories_admin_update on public.categories
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists categories_admin_delete on public.categories;
create policy categories_admin_delete on public.categories
  for delete to authenticated
  using (public.is_admin());

-- 3. products ---------------------------------------------------------------
-- anon sees only active products. authenticated users see active products
-- plus everything when they are admin. Nobody but admin can write.
alter table public.products enable row level security;

drop policy if exists products_read_public on public.products;
create policy products_read_public on public.products
  for select to anon
  using (is_active = true);

drop policy if exists products_read_auth on public.products;
create policy products_read_auth on public.products
  for select to authenticated
  using (is_active = true or public.is_admin());

drop policy if exists products_admin_insert on public.products;
create policy products_admin_insert on public.products
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists products_admin_update on public.products;
create policy products_admin_update on public.products
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists products_admin_delete on public.products;
create policy products_admin_delete on public.products
  for delete to authenticated
  using (public.is_admin());

-- 3b. product_sections ------------------------------------------------------
-- Public reads follow the same rule as products: only active products expose
-- their homepage placements. Admins can read and write every placement.
alter table public.product_sections enable row level security;

drop policy if exists product_sections_read on public.product_sections;
create policy product_sections_read on public.product_sections
  for select to anon, authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.products p
      where p.id = product_sections.product_id and p.is_active
    )
  );

drop policy if exists product_sections_admin_write on public.product_sections;
create policy product_sections_admin_write on public.product_sections
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 4. product_images ---------------------------------------------------------
alter table public.product_images enable row level security;

drop policy if exists product_images_read on public.product_images;
create policy product_images_read on public.product_images
  for select to anon, authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.products p
      where p.id = product_images.product_id and p.is_active
    )
  );

drop policy if exists product_images_admin_write on public.product_images;
create policy product_images_admin_write on public.product_images
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 5. cart_items -------------------------------------------------------------
-- Strictly owner-scoped. Guest carts are not supported (no anon writes).
alter table public.cart_items enable row level security;

drop policy if exists cart_items_own on public.cart_items;
create policy cart_items_own on public.cart_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 6. orders -----------------------------------------------------------------
-- A user may create and read their own orders. Only admin may change status.
alter table public.orders enable row level security;

drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Direct INSERT is deliberately NOT allowed. Orders are written only by the API
-- (orders.createOrder), which recomputes totals from the products table,
-- validates and decrements stock, and clears the cart in one transaction.
-- Without this a signed-in user could POST straight to /rest/v1/orders with
-- status 'delivered', payment_status 'paid' and total 0.
drop policy if exists orders_insert on public.orders;
revoke insert on public.orders from anon, authenticated;

drop policy if exists orders_admin_update on public.orders;
create policy orders_admin_update on public.orders
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists orders_admin_delete on public.orders;
create policy orders_admin_delete on public.orders
  for delete to authenticated
  using (public.is_admin());

-- 7. order_items ------------------------------------------------------------
-- Visibility follows the parent order.
alter table public.order_items enable row level security;

drop policy if exists order_items_select on public.order_items;
create policy order_items_select on public.order_items
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.orders o
      where o.id = order_items.order_id and o.user_id = auth.uid()
    )
  );

-- Same rule as orders: line items are created only by the API
-- (orders.createOrder).
drop policy if exists order_items_insert on public.order_items;
revoke insert on public.order_items from anon, authenticated;

drop policy if exists order_items_admin_write on public.order_items;
create policy order_items_admin_write on public.order_items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 8. reviews ----------------------------------------------------------------
-- Publicly readable (with reviewer_name), writable only by the author.
alter table public.reviews enable row level security;

drop policy if exists reviews_read on public.reviews;
create policy reviews_read on public.reviews
  for select to anon, authenticated
  using (true);

-- verified_purchase and reviewer_name are server-derived: reviews.createReview()
-- in the API sets the badge from a delivered order and the name from the
-- reviewer's profile. The old trg_reviews_server_fields trigger enforced that
-- for direct PostgREST writes too; with no triggers left, direct writes are
-- closed instead - a signed-in user must not be able to POST /rest/v1/reviews
-- with verified_purchase: true. Reviews are written only by the API (app_api,
-- section 15).
drop policy if exists reviews_insert_own on public.reviews;
drop policy if exists reviews_update_own on public.reviews;
drop policy if exists reviews_delete_own on public.reviews;
revoke insert, update, delete on public.reviews from anon, authenticated;

-- 9. size_guide -------------------------------------------------------------
alter table public.size_guide enable row level security;

drop policy if exists size_guide_read on public.size_guide;
create policy size_guide_read on public.size_guide
  for select to anon, authenticated
  using (true);

drop policy if exists size_guide_admin_write on public.size_guide;
create policy size_guide_admin_write on public.size_guide
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 10. material_info ---------------------------------------------------------
alter table public.material_info enable row level security;

drop policy if exists material_info_read on public.material_info;
create policy material_info_read on public.material_info
  for select to anon, authenticated
  using (true);

drop policy if exists material_info_admin_write on public.material_info;
create policy material_info_admin_write on public.material_info
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 11. storage: product-images bucket ----------------------------------------
-- Public read (it is a public bucket), admin-only writes. This is what lets
-- the API upload images with the admin's own JWT instead of service_role.
drop policy if exists product_images_storage_read on storage.objects;
create policy product_images_storage_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'product-images');

drop policy if exists product_images_storage_insert on storage.objects;
create policy product_images_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists product_images_storage_update on storage.objects;
create policy product_images_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists product_images_storage_delete on storage.objects;
create policy product_images_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-images' and public.is_admin());

-- 12. landing_page_content ----------------------------------------------------
-- Public read for the storefront; only admins can change the landing copy.
alter table public.landing_page_content enable row level security;

drop policy if exists landing_page_content_read on public.landing_page_content;
create policy landing_page_content_read on public.landing_page_content
  for select to anon, authenticated
  using (true);

drop policy if exists landing_page_content_admin_write on public.landing_page_content;
create policy landing_page_content_admin_write on public.landing_page_content
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 13. store_settings ---------------------------------------------------------
-- Public read so the cart and checkout can quote the delivery fee; only admins
-- can change it.
alter table public.store_settings enable row level security;

drop policy if exists store_settings_read on public.store_settings;
create policy store_settings_read on public.store_settings
  for select to anon, authenticated
  using (true);

drop policy if exists store_settings_admin_write on public.store_settings;
create policy store_settings_admin_write on public.store_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 14. Functions that moved into the API service --------------------------------
-- The order, payment and admin user functions that used to live here (and in
-- schema.sql) are JavaScript in the API now, each one a Postgres transaction:
--   order-rules.js   deliveryFee(), orderTotals()
--   orders.js        createOrder(), setOrderStatus() (+ restock),
--                    expireUnpaidOrders()
--   payment-ops.js   beginPayment(), recordPaymentCheckout(),
--                    settleOrderPaid(), settleOrderFailed()
--   accounts.js      ensureProfile(), listUsers(), setUserRole()
-- Drop them from databases created before that change (schema.sql drops them
-- too: both files are idempotent). is_admin() above stays - it is the predicate
-- the RLS policies call, not an operation.
drop function if exists public.create_order(jsonb, jsonb, jsonb, text, text, text, text);
drop function if exists public.order_totals(numeric, text);
drop function if exists public.order_totals(numeric);
drop function if exists public.order_delivery_fee(numeric, text);
drop function if exists public.begin_payment(uuid);
drop function if exists public.mark_order_paid(text, bigint, text, text, text, timestamptz);
drop function if exists public.mark_payment_failed(text, text, text);
drop function if exists public.expire_unpaid_orders(int);
drop function if exists public.record_payment_checkout(uuid, text, text);
drop function if exists public.admin_list_users(text, uuid);
drop function if exists public.admin_set_user_role(uuid, text);

-- payment_service (the old supabase/payment_role.sql) was the restricted login
-- for the two settlement functions only. The API now connects as app_api
-- (section 15) and settles inside its own transaction, so the role is retired.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'payment_service') then
    -- First take the login away and strip everything it could reach; the role
    -- itself can be dropped afterwards when the executing role is allowed to.
    begin
      execute 'alter role payment_service nologin';
    exception when others then
      raise notice 'Could not disable payment_service login: %', sqlerrm;
    end;
    begin
      execute 'revoke all on schema public from payment_service';
      execute 'drop owned by payment_service';
      execute 'drop role payment_service';
    exception when others then
      raise notice 'payment_service could not be dropped (%); it can no longer log in and holds no privileges - drop it from the dashboard when convenient.', sqlerrm;
    end;
  end if;
end $$;

-- 15. app_api - the API service's own login role --------------------------------
-- supabase/api_role.sql creates the role; this section grants it exactly what
-- the API uses and gives it RLS policies.
--
-- The API owns every operation: it connects with pg as app_api over DATABASE_URL
-- and runs each operation inside BEGIN ... COMMIT (db.js), so a failure half way
-- rolls the whole thing back - all in, or nothing. RLS still applies to app_api
-- (the role is not a table owner and cannot bypass it); the policies below allow
-- it every row because authorization is decided by the API (requireAuth /
-- requireAdmin and the operations themselves). The anon and authenticated
-- policies in sections 1-13 are what protect the publishable key the storefront
-- holds.
--
-- Everything here is skipped with a notice on a database where
-- supabase/api_role.sql has not been run yet - run api_role.sql, then re-run
-- this file.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    raise notice 'Role app_api does not exist yet - run supabase/api_role.sql, then re-run this file.';
    return;
  end if;

  grant usage on schema public to app_api;
  grant select, insert, update, delete on all tables in schema public to app_api;
  grant execute on function public.is_admin() to app_api;

  -- auth.users is owned by Supabase Auth and is never touched directly: the
  -- auth schema belongs to supabase_admin and postgres has no grant option on
  -- it, so `grant usage on schema auth` is a silent no-op and a table grant on
  -- auth.users stays unreachable (42501 permission denied for schema auth);
  -- RLS on auth.users has no policy for app_api either. Both directions go
  -- through views owned by postgres (schema.sql), which run with the owner's
  -- privileges: public.account_directory for the admin user list (select only)
  -- and public.account_roles for role changes (select + update of
  -- raw_app_meta_data). Neither is reachable from anon or authenticated.
  grant select on public.account_directory to app_api;
  grant select, update on public.account_roles to app_api;
end $$;

do $$
declare
  tbl text;
begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    return;
  end if;
  foreach tbl in array array[
    'profiles', 'categories', 'products', 'product_sections', 'product_images',
    'cart_items', 'orders', 'order_items', 'reviews', 'size_guide',
    'material_info', 'landing_page_content', 'store_settings'
  ]
  loop
    execute format('drop policy if exists app_api_access on public.%I', tbl);
    execute format(
      'create policy app_api_access on public.%I for all to app_api using (true) with check (true)',
      tbl
    );
  end loop;
end $$;
