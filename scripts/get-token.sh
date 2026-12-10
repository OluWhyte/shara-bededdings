#!/usr/bin/env bash
# Prints a Supabase access token for an account, for poking the API with curl.
#
#   TOKEN=$(./scripts/get-token.sh dev.admin@shara-beddings.dev 'SharaDevTest123!')
#   curl -s http://localhost:3001/api/admin/orders -H "Authorization: Bearer $TOKEN"
#
# Tokens last an hour and carry the role the account had at sign-in, so re-run
# this after a promotion changes it.

set -u

EMAIL="${1:-}"
PASSWORD="${2:-}"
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

curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $SUPABASE_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | python3 -c '
import json, sys
payload = json.load(sys.stdin)
token = payload.get("access_token")
if not token:
    code = payload.get("error_code") or payload.get("error") or "unknown"
    msg = payload.get("msg") or payload.get("error_description") or ""
    print(f"sign-in failed: {code} {msg}".strip(), file=sys.stderr)
    raise SystemExit(1)
print(token)
'
