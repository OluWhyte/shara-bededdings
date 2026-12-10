#!/usr/bin/env bash
# Promotes an existing account to admin by setting app_metadata.role = "admin".
#
#   ./scripts/promote-admin.sh you@example.com
#
# app_metadata is writable only by the Auth service, so this goes through SQL as
# the database owner (same effect as Authentication > Users > Edit > App
# Metadata in the dashboard). The user must sign in again afterwards: the role is
# baked into the JWT at sign-in time, and an old token keeps the old claim.

set -u

EMAIL="${1:-}"
if [ -z "$EMAIL" ]; then
  echo "usage: $0 <email>" >&2
  exit 1
fi

case "$EMAIL" in
  *[!A-Za-z0-9._+@-]*)
    echo "refusing: '$EMAIL' contains unexpected characters" >&2
    exit 1
    ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PROJECT_REF="$(grep -m1 '^SUPABASE_URL=' .env | cut -d= -f2- | sed -E 's|https://([^.]+)\.supabase\.co.*|\1|')"
if [ -z "$PROJECT_REF" ]; then
  echo "Could not read the project ref from SUPABASE_URL in .env" >&2
  exit 1
fi

if [ ! -f .env.migration ]; then
  echo "Missing .env.migration (needs SUPABASE_DB_PASSWORD)" >&2
  exit 1
fi
SUPABASE_DB_PASSWORD="$(grep -m1 '^SUPABASE_DB_PASSWORD=' .env.migration | cut -d= -f2-)"
export SUPABASE_DB_PASSWORD

SQL="update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'admin')
where email = '$EMAIL';"

echo "Promoting $EMAIL on project $PROJECT_REF ..."
# The write first, then a separate read to confirm: the CLI's JSON output is
# pretty-printed across several lines, so parsing the update's own RETURNING
# value is brittle. A read-only select afterwards is simple and verifiable.
supabase db query --remote="$PROJECT_REF" --yes "$SQL" > /dev/null 2>&1

CHECK="$(supabase db query --remote="$PROJECT_REF" --read-only -o csv \
  "select email, coalesce(raw_app_meta_data->>'role', 'customer') as role,
          (email_confirmed_at is not null) as confirmed
   from auth.users where email = '$EMAIL';" 2>/dev/null | grep '@' || true)"

if [ -z "$CHECK" ]; then
  echo
  echo "No user with that email. Sign up first at http://localhost:3002/login,"
  echo "then run this again."
  exit 1
fi

echo "  $CHECK"
case "$CHECK" in
  *",admin,"*)
    echo
    echo "Done. Now sign out and back in at http://localhost:3002/login so the new"
    echo "claim reaches your token (an existing token keeps the old claim), then run:"
    echo "  ./scripts/admin-check.sh $EMAIL '<password>'"
    ;;
  *)
    echo
    echo "The role did not stick - check the project ref and try the dashboard"
    echo "(Authentication > Users > [user] > Edit > App Metadata)."
    exit 1
    ;;
esac
