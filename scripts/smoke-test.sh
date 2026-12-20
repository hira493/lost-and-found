#!/usr/bin/env bash
# Smoke test for the running Docker stack (docker compose up).
# Used by the CI pipelines (Jenkinsfile and .github/workflows/ci.yml). Can also be run locally:
#     bash scripts/smoke-test.sh
# Set SKIP_WRITE=1 to skip the test that posts a report (keeps your local data clean).

set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
ADMIN_TOKEN="${ADMIN_TOKEN:-admin123}"
pass=0

ok()   { echo "PASS  $1"; pass=$((pass + 1)); }
fail() { echo "FAIL  $1"; exit 1; }

echo "Waiting for the website at $BASE_URL ..."
for i in $(seq 1 30); do
  if curl -fs "$BASE_URL/" > /dev/null; then break; fi
  [ "$i" -eq 30 ] && fail "website did not start"
  sleep 2
done

# Responses are saved in variables before checking them: piping curl straight
# into "grep -q" can fail under pipefail when grep stops reading early.
has() { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }

# 0. Health check used by Docker and Kubernetes
health=$(curl -fs "$BASE_URL/healthz") || fail "GET /healthz"
has "$health" '"ok"' && ok "health check answers" || fail "health check content"

# 1. Pages load
page=$(curl -fs "$BASE_URL/") || fail "public board page"
has "$page" "CampusFind" && ok "public board page loads" || fail "public board page content"
page=$(curl -fs "$BASE_URL/admin") || fail "admin page"
has "$page" "Admin sign in" && ok "admin page loads" || fail "admin page content"

# 2. Public API returns a JSON list
list=$(curl -fs "$BASE_URL/api/items") || fail "GET /api/items"
[ "${list:0:1}" = "[" ] && ok "GET /api/items returns a list" || fail "GET /api/items is not a list"

# 3. Admin API is protected
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/admin/items")
[ "$code" = "401" ] && ok "admin API refuses requests without a token" || fail "admin API without token returned $code"
code=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE_URL/api/admin/items")
[ "$code" = "200" ] && ok "admin API accepts the admin token" || fail "admin API with token returned $code"

# 4. Server-side validation rejects a bad report
code=$(curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
  -d '{"type":"lost","title":"x"}' "$BASE_URL/api/items")
[ "$code" = "400" ] && ok "invalid report is rejected (400)" || fail "invalid report returned $code"

# 5. A valid report is saved in MongoDB and appears on the board
if [ "${SKIP_WRITE:-0}" != "1" ]; then
  title="CI test item $(date +%s)"
  code=$(curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
    -d "{\"type\":\"found\",\"title\":\"$title\",\"category\":\"Test\",\"description\":\"Created by the CI smoke test\",\"location\":\"CI\",\"contactEmail\":\"ci@example.com\"}" \
    "$BASE_URL/api/items")
  [ "$code" = "201" ] && ok "valid report is saved (201)" || fail "valid report returned $code"
  list=$(curl -fs "$BASE_URL/api/items") || fail "GET /api/items after saving"
  has "$list" "$title" && ok "saved report appears on the board" || fail "saved report not listed"
  has "$list" "ci@example.com" && fail "public API exposes the reporter email" || ok "public API hides the reporter email"
fi

# 6. The seed container loaded the CampusFind database
users=$(docker compose exec -T mongo mongosh campusfind --quiet --eval "db.users.countDocuments()" | tr -d '\r')
items=$(docker compose exec -T mongo mongosh campusfind --quiet --eval "db.items.countDocuments()" | tr -d '\r')
[ "$users" = "7" ] && ok "campusfind.users has 7 documents" || fail "campusfind.users has $users documents"
[ "$items" -ge 52 ] && ok "campusfind.items has $items documents" || fail "campusfind.items has $items documents"

echo
echo "All $pass checks passed."
