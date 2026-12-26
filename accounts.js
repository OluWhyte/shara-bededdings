// Account operations - profiles and the admin user directory.
//
// ensureProfile() replaces the on_auth_user_created database trigger: Supabase
// Auth writes auth.users directly during signup, which the API cannot hook, so
// the profile row is created lazily on the user's first authenticated API call
// ("insert ... on conflict do nothing" is one atomic statement and a no-op for
// every existing account).
//
// The admin directory reads auth.users, which the removed SQL functions
// (admin_list_users / admin_set_user_role) reached with SECURITY DEFINER. The
// API now connects as the app_api role and goes through two views owned by
// postgres (schema.sql), because app_api can never read auth.users directly:
// the auth schema belongs to supabase_admin (no USAGE for app_api, and postgres
// has no grant option to hand it out) and auth.users has RLS with no policy for
// app_api. public.account_directory is the read side (email, role, confirmation
// and the two timestamps); public.account_roles is the write side
// (id, email, raw_app_meta_data) that role changes update.

const db = require('./db');

const PROFILE_COLUMNS = ['first_name', 'last_name', 'phone', 'address'];

function textOrNull(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

// Name columns for a fresh profile, derived the same way the removed
// handle_new_user() trigger did: explicit first/last name, then full_name split
// on the first space, then the local part of the email, then 'customer'.
// Never derived from the full email address (it is a public display name).
function profileNamesFromUser(user) {
  const metadata = (user && user.user_metadata) || {};
  const fullName = String(metadata.full_name || '').trim();
  const firstPart = fullName.split(' ')[0];
  const rest = fullName.slice(firstPart.length).trim();
  const emailLocal = String((user && user.email) || '').split('@')[0];
  return {
    first_name:
      textOrNull(metadata.first_name) || textOrNull(firstPart) || textOrNull(emailLocal) || 'customer',
    last_name: textOrNull(metadata.last_name) || textOrNull(rest) || ''
  };
}

// Every signed-in account has a profile row. Called from the auth middleware, so
// a freshly signed-up customer gets one before they can reach any route that
// needs it (cart inserts and orders reference profiles.id).
async function ensureProfile(user) {
  if (!user || !user.id) return null;
  const names = profileNamesFromUser(user);
  const rows = await db.query(
    `insert into public.profiles (id, first_name, last_name)
     values ($1, $2, $3)
     on conflict (id) do nothing
     returning *`,
    [user.id, names.first_name, names.last_name]
  );
  return rows[0] || null;
}

async function getProfile(userId) {
  const rows = await db.query('select * from public.profiles where id = $1', [userId]);
  return rows[0] || null;
}

// Partial update of the supported columns only (the route validates the payload
// with parseProfilePayload first). updated_at is written here - the API owns it
// now that there is no set_updated_at trigger.
async function updateProfile(userId, updates = {}) {
  const params = [];
  const sets = ['updated_at = now()'];
  for (const column of PROFILE_COLUMNS) {
    if (updates[column] === undefined) continue;
    params.push(updates[column]);
    sets.push(`${column} = $${params.length}`);
  }
  params.push(userId);
  const rows = await db.query(
    `update public.profiles set ${sets.join(', ')} where id = $${params.length} returning *`,
    params
  );
  return rows[0] || null;
}

// All accounts, newest first, with profile details, account status and how many
// orders each customer has placed. Optional search matches email, name or phone
// (case-insensitive substring, matched with position() so `%` and `_` are
// literal characters). The account columns come from public.account_directory,
// the postgres-owned view over auth.users (see the header note); only admin
// routes call this.
async function listUsers({ search, userId } = {}) {
  const term = textOrNull(search);
  return db.query(
    `select
       u.id,
       u.email,
       u.role,
       u.email_confirmed,
       u.created_at,
       u.last_sign_in_at,
       coalesce(p.first_name, '') as first_name,
       coalesce(p.last_name, '') as last_name,
       coalesce(p.full_name, '') as full_name,
       p.phone,
       p.address,
       coalesce(o.order_count, 0) as order_count,
       o.last_order_at
     from public.account_directory u
     left join public.profiles p on p.id = u.id
     left join lateral (
       select count(*) as order_count, max(ord.created_at) as last_order_at
         from public.orders ord
        where ord.user_id = u.id
     ) o on true
     where ($1::uuid is null or u.id = $1::uuid)
       and (
         $2::text is null
         or position(
           lower(btrim($2::text)) in lower(
             coalesce(u.email, '') || ' ' ||
             coalesce(p.full_name, '') || ' ' ||
             coalesce(p.phone, '')
           )
         ) > 0
       )
     order by u.created_at desc`,
    [userId || null, term]
  );
}

// Promotes or demotes an account. app_metadata is what is_admin() reads in the
// RLS policies; the new role reaches the user's token on their next sign-in, a
// session already open keeps the old claim until it expires. Returns null when
// the id does not exist so the route can answer 404.
//
// The write goes through public.account_roles, the narrow updatable view over
// auth.users (id, email, raw_app_meta_data) defined in schema.sql: auth.users is
// owned by Supabase Auth and the API's role cannot be granted UPDATE on it, so
// the view (owned by the SQL editor) is the one place the role claim is written.
async function setUserRole(userId, role) {
  const value = textOrNull(role);
  const rows = await db.query(
    `update public.account_roles u
        set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
                                || jsonb_build_object('role', $2::text)
      where u.id = $1
      returning u.id, u.email`,
    [userId, value]
  );
  if (!rows[0]) return null;
  return { id: userId, email: rows[0].email, role: value };
}

// Reviews written by one customer, with the brief product shape the admin user
// detail page shows (same embed as `reviews.select('*, products (id, name, slug)')`).
async function reviewsForUser(userId) {
  return db.query(
    `select r.*,
            case when p.id is null then null
                 else jsonb_build_object('id', p.id, 'name', p.name, 'slug', p.slug)
            end as products
       from public.reviews r
       left join public.products p on p.id = r.product_id
      where r.user_id = $1
      order by r.created_at desc`,
    [userId]
  );
}

module.exports = {
  PROFILE_COLUMNS,
  profileNamesFromUser,
  ensureProfile,
  getProfile,
  updateProfile,
  listUsers,
  setUserRole,
  reviewsForUser
};
