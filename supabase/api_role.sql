-- AffordableComfort - the API service's own database login (app_api)
-- ---------------------------------------------------------------------------
-- Run this ONCE by hand in the Supabase SQL editor, before setting DATABASE_URL.
--
-- The Express API owns every operation: it connects to Postgres directly with
-- pg as this role (DATABASE_URL) and runs each operation inside BEGIN ... COMMIT
-- (db.js), so it either completes in full or leaves nothing behind. This file
-- creates the login role and its timeouts; supabase/policies.sql (section 15)
-- grants its table privileges and RLS policies - re-run policies.sql after this
-- file so section 15 sees the role.
--
-- What the role can do (all granted in policies.sql section 15):
--   * select / insert / update / delete on the public tables the API serves
--     (profiles, categories, products, product_sections, product_images,
--     cart_items, orders, order_items, reviews, size_guide, material_info,
--     landing_page_content, store_settings);
--   * select on the postgres-owned view public.account_directory (schema.sql)
--     for the admin user directory. Never auth.users directly: the auth schema
--     belongs to supabase_admin, so app_api has no USAGE on it and any direct
--     read fails with 42501 permission denied for schema auth;
--   * select / update on the narrow updatable view public.account_roles (id,
--     email, raw_app_meta_data - schema.sql) for role changes;
--   * execute on public.is_admin().
-- It is NOT a table owner and does NOT bypass RLS: the `to app_api` policies
-- apply to it, and the anon / authenticated policies still guard the public key
-- the storefront holds.
--
-- SECURITY NOTE: DATABASE_URL carries the API's own data access. Keep it
-- server-side only (never NEXT_PUBLIC_, never in frontend/.env.local, never in
-- logs). A leaked DATABASE_URL is equivalent to the API's authority; that is
-- the trade-off of moving every operation into the service.
--
-- Steps
--   1. Replace CHANGE-ME-STRONG-PASSWORD below with a long random password
--      (32+ characters). Avoid ':', '@', '/', '?' and '#' - those are reserved
--      characters in a Postgres connection URI.
--   2. Run this file in the Supabase SQL editor.
--   3. Re-run supabase/policies.sql so section 15 applies the role's grants
--      and policies.
--   4. Build DATABASE_URL from the pooler details (Project Settings ->
--      Database -> Connection string -> Session pooler):
--        postgresql://app_api.<project-ref>:<password>@
--          aws-1-<region>.pooler.supabase.com:5432/postgres
--      For this project (us-east-2) that host is aws-1-us-east-2.pooler.supabase.com.
--      No sslmode: db.js pins the Supabase Root 2021 CA and verifies the server
--      certificate itself (sslmode=require/verify-full fail against Supabase's
--      self-signed chain with pg 8.x).
--      Note the role.<project-ref> user format: the pooler needs the project
--      ref because a custom role is not unique across projects.
--
-- Idempotent: re-running resets the password and re-asserts the settings.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_api') then
    alter role app_api with login password 'CHANGE-ME-STRONG-PASSWORD' noinherit;
  else
    create role app_api login password 'CHANGE-ME-STRONG-PASSWORD' noinherit;
  end if;
end $$;

grant usage on schema public to app_api;

-- Every API call is a short transaction from a serverless function: never let a
-- stuck connection sit in one.
alter role app_api set statement_timeout = '15s';
alter role app_api set idle_in_transaction_session_timeout = '15s';

-- Verify after running policies.sql (prints true / false / true):
--   select has_table_privilege('app_api', 'public.orders', 'select');          -- true
--   select rolbypassrls from pg_roles where rolname = 'app_api';                -- false
--   select has_function_privilege('app_api', 'public.is_admin()', 'execute');   -- true
