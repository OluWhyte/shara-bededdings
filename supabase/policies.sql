-- AffordableComfort - Row Level Security policies
-- ---------------------------------------------------------------------------
-- Security model
--   anon            read-only public catalogue (storefront, no login)
--   authenticated   USER privilege: own cart, own orders, own reviews, own
--                   profile. Cannot touch catalogue or other users' rows.
--                   Public catalogue reads include the store delivery fee.
--   admin           ADMIN privilege: full write on the catalogue and orders.
--                   Identified by the signed JWT claim app_metadata.role.
--
-- Two rules make this airtight:
--   1. Nothing in the request path uses service_role, so no query ever
--      bypasses RLS. Every API call runs as the caller's own JWT.
--   2. is_admin() reads auth.jwt(), not a table. A SECURITY DEFINER lookup on
--      profiles would recurse (policies on profiles -> select profiles) and
--      would be an RLS bypass. The JWT claim is signed by Supabase Auth, so a
--      user cannot forge or self-assign it.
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

-- Direct INSERT is deliberately NOT allowed. Orders are written only through
-- public.create_order() (security definer), which recomputes totals from the
-- products table, validates and decrements stock, and clears the cart in one
-- transaction. Without this a signed-in user could POST straight to
-- /rest/v1/orders with status 'delivered', payment_status 'paid' and total 0.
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

-- Same rule as orders: line items are created only by public.create_order().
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

-- verified_purchase and reviewer_name are overwritten by the
-- trg_reviews_server_fields trigger (schema.sql), so the values a client sends
-- for them are ignored - a user cannot award themselves "Verified purchase".
drop policy if exists reviews_insert_own on public.reviews;
create policy reviews_insert_own on public.reviews
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists reviews_update_own on public.reviews;
create policy reviews_update_own on public.reviews
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists reviews_delete_own on public.reviews;
create policy reviews_delete_own on public.reviews
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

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

-- 14. order functions ---------------------------------------------------------
-- create_order() is SECURITY DEFINER, which is the one deliberate exception to
-- "every query runs as the caller": it is the single write path into orders and
-- order_items now that direct INSERT is revoked. It takes the customer from
-- auth.uid(), never from an argument, and ignores client-supplied totals,
-- status and payment_status. Only signed-in callers may execute it.
revoke all on function public.create_order(jsonb, jsonb, jsonb, text, text, text, text) from public, anon;
grant execute on function public.create_order(jsonb, jsonb, jsonb, text, text, text, text) to authenticated;

revoke all on function public.order_totals(numeric, text) from public, anon;
grant execute on function public.order_totals(numeric, text) to authenticated;

revoke all on function public.order_delivery_fee(numeric, text) from public, anon;
grant execute on function public.order_delivery_fee(numeric, text) to authenticated;

-- 15. admin user directory -----------------------------------------------------
-- The admin panel shows emails, account status and the app_metadata role, all
-- of which live in auth.users where PostgREST cannot reach. The API keeps its
-- "no service_role key" rule, so these two SECURITY DEFINER helpers are the
-- only window into auth.users. Both check public.is_admin() (the signed JWT
-- claim) themselves and are executable by authenticated only, so a non-admin
-- gets zero rows / insufficient_privilege instead of another account's data.
-- Arguments are bound RPC parameters, never concatenated into SQL; the search
-- term is matched with position() so `%` and `_` are literal characters.
create or replace function public.admin_list_users(
  p_search text default null,
  p_user_id uuid default null
)
returns table (
  id uuid,
  email text,
  role text,
  email_confirmed boolean,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  first_name text,
  last_name text,
  full_name text,
  phone text,
  address jsonb,
  order_count bigint,
  last_order_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    u.id,
    u.email::text as email,
    coalesce(nullif(u.raw_app_meta_data ->> 'role', ''), 'customer') as role,
    (u.email_confirmed_at is not null) as email_confirmed,
    u.created_at,
    u.last_sign_in_at,
    coalesce(p.first_name, '') as first_name,
    coalesce(p.last_name, '') as last_name,
    coalesce(p.full_name, '') as full_name,
    p.phone,
    p.address,
    coalesce(o.order_count, 0) as order_count,
    o.last_order_at
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join lateral (
    select count(*) as order_count, max(ord.created_at) as last_order_at
    from public.orders ord
    where ord.user_id = u.id
  ) o on true
  where public.is_admin()
    and (p_user_id is null or u.id = p_user_id)
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or position(
        lower(btrim(p_search)) in lower(
          coalesce(u.email, '') || ' ' ||
          coalesce(p.full_name, '') || ' ' ||
          coalesce(p.phone, '')
        )
      ) > 0
    )
  order by u.created_at desc;
$$;

revoke all on function public.admin_list_users(text, uuid) from public, anon;
grant execute on function public.admin_list_users(text, uuid) to authenticated;

-- Role changes write app_metadata, which is what public.is_admin() reads.
-- Only an admin may call this, and an admin cannot demote themselves (the last
-- admin could otherwise lock everyone out of the panel). Returns null when the
-- id does not exist so the API can answer 404. The new role reaches the user's
-- token on their next sign-in; a session already open keeps the old claim.
create or replace function public.admin_set_user_role(p_user_id uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := lower(btrim(coalesce(p_role, '')));
  v_email text;
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'customer') then
    raise exception 'role must be admin or customer' using errcode = 'P0001';
  end if;
  if p_user_id = auth.uid() and v_role <> 'admin' then
    raise exception 'You cannot remove your own admin role.' using errcode = 'P0001';
  end if;

  update auth.users u
     set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
                             || jsonb_build_object('role', v_role)
   where u.id = p_user_id
   returning u.email::text into v_email;

  if v_email is null then
    return null;
  end if;
  return jsonb_build_object('id', p_user_id, 'email', v_email, 'role', v_role);
end;
$$;

revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
