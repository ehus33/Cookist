#!/usr/bin/env bash
set -euo pipefail

[[ -f /.dockerenv ]] || { echo "Run this test in a disposable container." >&2; exit 1; }
root=/opt/cookist-staging
old=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
new=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export old new
mkdir -p /tmp/stubs "$root/source-$old" "$root/source-$new"
touch "$root/source-$old/compose.yaml" "$root/source-$new/compose.yaml"
export PATH="/tmp/stubs:$PATH"
export TEST_LOG=/tmp/deploy-test.log
export TEST_STATE=/tmp/deploy-test-state
export COOKIST_STAGING_AUTH_DOMAIN=https://staging-team.auth.us-west-2.amazoncognito.com
export COOKIST_STAGING_AUTH_CLIENT_ID=stagingClient123
export COOKIST_STAGING_AUTH_COOKIE_NAME=AWSELBAuthSessionCookie

cat > /tmp/stubs/git <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == ls-remote ]]; then
  printf 'resolve %s\n' "$3" >> "$TEST_LOG"
  if [[ "${TEST_BRANCH_MOVES:-0}" == 1 ]] && grep -q ' compose .* build' "$TEST_LOG"; then
    printf '%s\t%s\n' "$old" "$3"
  else
    printf '%s\t%s\n' "${TEST_BRANCH_HEAD:-$new}" "$3"
  fi
elif [[ "$1" == check-ref-format ]]; then
  [[ "$2" != *".."* ]]
elif [[ "$*" == *'rev-parse HEAD'* ]]; then
  echo "$new"
fi
EOF
cat > /tmp/stubs/docker <<'EOF'
#!/usr/bin/env bash
echo "$PWD docker $*" >> "$TEST_LOG"
echo "allowed origins: ${ALLOWED_ORIGINS:-unset}" >> "$TEST_LOG"
echo "staging auth: ${COOKIST_STAGING_AUTH_DOMAIN:-unset} ${COOKIST_STAGING_AUTH_CLIENT_ID:-unset} ${COOKIST_STAGING_AUTH_COOKIE_NAME:-unset}" >> "$TEST_LOG"
if [[ "$1" == inspect ]]; then
  echo "sha256:$4"
elif [[ "$1" == compose ]]; then
  if [[ "$*" == *' build' && "${TEST_BUILD_FAIL:-0}" == 1 ]]; then
    exit 1
  fi
  if [[ "$*" == *' up '* ]]; then
    if [[ "$PWD" == *"source-$new" ]]; then
      echo new > "$TEST_STATE"
      [[ "${TEST_UP_FAIL:-0}" != 1 ]]
    else
      echo old > "$TEST_STATE"
    fi
  fi
fi
EOF
cat > /tmp/stubs/curl <<'EOF'
#!/usr/bin/env bash
if [[ "${TEST_HEALTH_FAIL:-0}" == 1 && "$(cat "$TEST_STATE")" == new ]]; then
  exit 1
fi
if [[ "$*" == *'/health'* ]]; then
  echo '{"status":"ok"}'
elif [[ "$*" != *'/assets/'* ]]; then
  echo '<script src="/assets/app.js"></script><link href="/assets/app.css">'
fi
EOF
cat > /tmp/stubs/sleep <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x /tmp/stubs/*

reset_case() {
  ln -sfn "$root/source-$old" "$root/current"
  : > "$TEST_LOG"
  echo old > "$TEST_STATE"
  unset TEST_BRANCH_HEAD TEST_BRANCH_MOVES TEST_BUILD_FAIL TEST_UP_FAIL TEST_HEALTH_FAIL
}

reset_case
bash /tests/deploy.sh "$new"
[[ "$(readlink -f "$root/current")" == "$root/source-$new" ]]
grep -q 'allowed origins: http://localhost:18080,http://127.0.0.1:18080,https://staging.trymachi.com' "$TEST_LOG"
grep -q 'staging auth: https://staging-team.auth.us-west-2.amazoncognito.com stagingClient123 AWSELBAuthSessionCookie' "$TEST_LOG"
[[ "$(readlink -f "$root/rollback")" == "$root/source-$old" ]]
grep -q 'image tag sha256:cookist-staging-gateway-1 cookist-staging-rollback-gateway:latest' "$TEST_LOG"

reset_case
export TEST_BRANCH_HEAD="$old"
bash /tests/deploy.sh "$new" feature/staging-preview
! grep -q ' compose .* build' "$TEST_LOG"
grep -Fxq 'resolve refs/heads/feature/staging-preview' "$TEST_LOG"

reset_case
bash /tests/deploy.sh "$new" feature/staging-preview
[[ "$(grep -Fxc 'resolve refs/heads/feature/staging-preview' "$TEST_LOG")" == 2 ]]
[[ "$(readlink -f "$root/current")" == "$root/source-$new" ]]

reset_case
export TEST_BRANCH_MOVES=1
bash /tests/deploy.sh "$new" feature/staging-preview
grep -q ' compose .* build' "$TEST_LOG"
if grep -q ' compose .* up ' "$TEST_LOG"; then echo "Stale rollout was started." >&2; exit 1; fi
[[ "$(readlink -f "$root/current")" == "$root/source-$old" ]]

reset_case
export TEST_BUILD_FAIL=1
if bash /tests/deploy.sh "$new"; then echo "Build failure was accepted." >&2; exit 1; fi
grep -q 'image tag sha256:cookist-staging-gateway-1 cookist-staging-gateway:latest' "$TEST_LOG"
[[ "$(readlink -f "$root/current")" == "$root/source-$old" ]]

reset_case
export TEST_UP_FAIL=1
if bash /tests/deploy.sh "$new"; then echo "Failed rollout was accepted." >&2; exit 1; fi
grep -q "source-$old docker compose .* up --no-build --detach" "$TEST_LOG"
[[ "$(readlink -f "$root/current")" == "$root/source-$old" ]]

reset_case
export TEST_HEALTH_FAIL=1
if bash /tests/deploy.sh "$new"; then echo "Unhealthy rollout was accepted." >&2; exit 1; fi
[[ "$(cat "$TEST_STATE")" == old ]]
[[ "$(readlink -f "$root/current")" == "$root/source-$old" ]]

reset_case
bash /tests/deploy.sh "$new" master https://other-team.auth.us-west-2.amazoncognito.com otherClient team-cookie
grep -q 'staging auth: https://other-team.auth.us-west-2.amazoncognito.com otherClient team-cookie' "$TEST_LOG"

reset_case
if COOKIST_STAGING_AUTH_COOKIE_NAME= bash /tests/deploy.sh "$new"; then
  echo "Missing ALB cookie configuration was accepted." >&2
  exit 1
fi
! grep -q 'docker' "$TEST_LOG"

reset_case
if COOKIST_STAGING_AUTH_DOMAIN= COOKIST_STAGING_AUTH_CLIENT_ID= bash /tests/deploy.sh "$new"; then
  echo "Missing staging authentication configuration was accepted." >&2
  exit 1
fi
! grep -q 'docker' "$TEST_LOG"
echo "Staging deployment tests passed."
