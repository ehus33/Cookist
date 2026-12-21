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

cat > /tmp/stubs/git <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == ls-remote ]]; then
  printf '%s\trefs/heads/master\n' "${TEST_MASTER:-$new}"
elif [[ "$*" == *'rev-parse HEAD'* ]]; then
  echo "$new"
fi
EOF
cat > /tmp/stubs/docker <<'EOF'
#!/usr/bin/env bash
echo "$PWD docker $*" >> "$TEST_LOG"
echo "allowed origins: ${ALLOWED_ORIGINS:-unset}" >> "$TEST_LOG"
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
  unset TEST_MASTER TEST_BUILD_FAIL TEST_UP_FAIL TEST_HEALTH_FAIL
}

reset_case
bash /tests/deploy.sh "$new"
[[ "$(readlink -f "$root/current")" == "$root/source-$new" ]]
grep -q 'allowed origins: http://localhost:18080,http://127.0.0.1:18080' "$TEST_LOG"
[[ "$(readlink -f "$root/rollback")" == "$root/source-$old" ]]
grep -q 'image tag sha256:cookist-staging-gateway-1 cookist-staging-rollback-gateway:latest' "$TEST_LOG"

reset_case
export TEST_MASTER="$old"
bash /tests/deploy.sh "$new"
! grep -q ' compose .* build' "$TEST_LOG"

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
echo "Staging deployment tests passed."
