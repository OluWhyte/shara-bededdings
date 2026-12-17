#!/usr/bin/env bash
# Verifies that an account is an admin, and that the API enforces the roles.
#
#   ./scripts/admin-check.sh you@example.com 'your-password'
#
# Logs in the way the storefront does (Supabase password grant), reads the role
# out of the returned JWT, then calls the API with and without the token. Needs
# only curl + python3, plus the root .env holding SUPABASE_URL and
# SUPABASE_PUBLISHABLE_KEY.

set -u

EMAIL="${1:-}"
PASSWORD="${2:-}"
API="${API_URL:-http://localhost:3001}"

if [ -z "$EMAIL" ] || [ -z "$PASSWORD" ]; then
  echo "usage: $0 <email> <password>" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

read_env() {
  grep -m1 "^$1=" .env 2>/dev/null | cut -d= -f2- | sed 's/[[:space:]]*$//'
}
SUPABASE_URL="$(read_env SUPABASE_URL)"
SUPABASE_KEY="$(read_env SUPABASE_PUBLISHABLE_KEY)"

if [ -z "$SUPABASE_URL" ] || [ -z "$SUPABASE_KEY" ]; then
  echo "Could not read SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY from .env" >&2
  exit 1
fi

echo "Signing in as $EMAIL ..."
RESPONSE="$(curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $SUPABASE_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")"

TOKEN="$(printf '%s' "$RESPONSE" | python3 -c '
import json, sys
try:
    payload = json.load(sys.stdin)
except Exception:
    print("")
    sys.exit(0)
print(payload.get("access_token", ""))
')"

if [ -z "$TOKEN" ]; then
  printf '%s' "$RESPONSE" | python3 -c '
import json, sys
payload = json.load(sys.stdin)
code = payload.get("error_code") or payload.get("error") or "unknown"
msg = payload.get("msg") or payload.get("error_description") or ""
print(f"  FAILED: {code} - {msg}")
if code == "email_not_confirmed":
    print("  -> verify the address with the emailed OTP at /verify-email")
    print("     or turn off Authentication > Sign In / Providers > Confirm email")
'
  exit 1
fi

printf '%s' "$TOKEN" | python3 -c '
import base64, json, sys
token = sys.stdin.read().strip()
payload = token.split(".")[1]
payload += "=" * (-len(payload) % 4)
claims = json.loads(base64.urlsafe_b64decode(payload))
role = (claims.get("app_metadata") or {}).get("role") or "customer"
print(f"  signed in. JWT role = {role}")
print("  -> not an admin yet: set app_metadata.role = \"admin\", then sign in again"
      if role != "admin" else "  -> admin claim present in the token")
'

call() {
  local label="$1" method="$2" path="$3" auth="$4"
  local code
  if [ "$auth" = "token" ]; then
    code="$(curl -s -o /dev/null -w '%{http_code}' -X "$method" "$API$path" -H "Authorization: Bearer $TOKEN")"
  else
    code="$(curl -s -o /dev/null -w '%{http_code}' -X "$method" "$API$path")"
  fi
  printf '  %-42s %s  %s\n' "$method $path" "$code" "$label"
}

echo
echo "As a signed-out visitor (expect 401 / 200):"
call "public catalogue" GET /api/products anon
call "public categories" GET /api/categories anon
call "cart is private" GET /api/cart anon
call "admin is protected" GET /api/admin/products anon

echo
echo "As $EMAIL (expect 200 for cart; 200 admin only if admin):"
call "own cart" GET /api/cart token
call "own profile" GET /api/me token
call "admin products" GET /api/admin/products token
call "admin orders" GET /api/admin/orders token
