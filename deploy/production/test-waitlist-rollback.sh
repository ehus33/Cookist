#!/usr/bin/env bash
set -euo pipefail

baseline="${ROLLBACK_BASE_REVISION:?A rollback baseline revision is required}"
gateway="${CANDIDATE_GATEWAY_IMAGE:?A candidate gateway image is required}"
core="${CANDIDATE_CORE_IMAGE:?A candidate core image is required}"
run_id="${GITHUB_RUN_ID:?A GitHub run ID is required}"
run_attempt="${GITHUB_RUN_ATTEMPT:?A GitHub run attempt is required}"
[[ "$baseline" =~ ^[0-9a-f]{40}$ && "$run_id" =~ ^[0-9]+$ && "$run_attempt" =~ ^[0-9]+$ ]]

base_dir="${RUNNER_TEMP:?A runner temporary directory is required}/cookist-rollback-source"
override="$RUNNER_TEMP/cookist-rollback-compose.yaml"
project="cookist-rollback-$run_id-$run_attempt"
old_gateway="cookist-rollback-baseline:$baseline-$run_id-$run_attempt"
mkdir -p "$base_dir"
git fetch --depth 1 origin "$baseline"
git archive "$baseline" | tar -x -C "$base_dir"
docker build --platform linux/amd64 \
  --build-arg VITE_AUTH_MODE=cognito \
  --build-arg "VITE_COGNITO_ISSUER=$CANDIDATE_COGNITO_ISSUER" \
  --build-arg "VITE_COGNITO_CLIENT_ID=$CANDIDATE_COGNITO_CLIENT_ID" \
  --build-arg "VITE_COGNITO_DOMAIN=$CANDIDATE_COGNITO_DOMAIN" \
  -t "$old_gateway" -f "$base_dir/services/gateway/Dockerfile" "$base_dir"

export COMPOSE_DISABLE_ENV_FILE=1
export COOKIST_HOST_PORT=18081
export COOKIST_AUTH_MODE=cognito
export COOKIST_DEPLOYMENTS_ENABLED=false
export COOKIST_BILLING_ENABLED=false
export COOKIST_SELF_SERVICE_BILLING=false
export COOKIST_PUBLIC_ORIGIN=https://waitlist.example.test
export COOKIST_LAUNCH_WAITLIST_ROOT=/app/deployments/waitlist
export COOKIST_LAUNCH_WAITLIST_RESEND_API_KEY=
export COOKIST_LAUNCH_WAITLIST_FROM=
compose=(docker compose -p "$project" -f compose.yaml -f "$override")
cleanup() {
  local status=$?
  trap - EXIT
  if ! "${compose[@]}" down --volumes --remove-orphans; then
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT

start_gateway() {
  local image="$1" mode="${2:-real}" ready=false
  if [[ "$mode" == mock ]]; then
    cat > "$override" <<EOF
services:
  gateway:
    image: $image
  core:
    image: node:24-bookworm-slim
    entrypoint:
      - node
      - -e
      - |
        require('http').createServer((req, res) => {
          res.setHeader('content-type', 'application/json');
          if (req.url === '/health') return res.end('{"status":"ok"}');
          if (req.url === '/api/me' && req.headers.authorization === 'Bearer synthetic-token')
            return res.end('{"actorId":"synthetic-owner"}');
          if (req.url === '/api/me' && req.headers.authorization === 'Bearer synthetic-customer')
            return res.end('{"actorId":"cognito:synthetic:customer"}');
          res.statusCode = 401;
          res.end('{"error":"unauthorized"}');
        }).listen(8081, '0.0.0.0');
EOF
  else
    printf 'services:\n  gateway:\n    image: %s\n  core:\n    image: %s\n' "$image" "$core" > "$override"
  fi
  "${compose[@]}" up --no-build --detach
  for attempt in {1..60}; do
    if curl --silent --fail --connect-timeout 2 --max-time 5 http://127.0.0.1:18081/health |
      jq --exit-status '.status == "ok"' >/dev/null; then
      ready=true
      break
    fi
    sleep 2
  done
  if [[ "$ready" != true ]]; then
    "${compose[@]}" logs --no-color
    echo "Rollback compatibility stack failed to become healthy." >&2
    return 1
  fi
  [[ "$(docker inspect --format '{{.Image}}' "$("${compose[@]}" ps -q gateway)")" == \
     "$(docker image inspect --format '{{.Id}}' "$image")" ]]
}

join_waitlist() {
  local email="$1"
  jq -n --arg email "$email" '{email:$email,consent:true}' |
    curl --fail --silent --show-error --connect-timeout 2 --max-time 5 -X POST -H 'Origin: https://waitlist.example.test' \
      -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:18081/api/launch-waitlist |
    jq --exit-status '.joined == true' >/dev/null
}

state_checksum() {
  "${compose[@]}" exec -T gateway sh -c \
    'find /app/deployments/waitlist -type f -name "*.json" -exec sha256sum {} + | sort | sha256sum'
}

entry_count() {
  "${compose[@]}" exec -T gateway sh -c 'find /app/deployments/waitlist -type f -name "*.json" | wc -l'
}

start_gateway "$old_gateway"
join_waitlist old@example.test
[[ "$(entry_count)" -eq 1 ]]
old_state="$(state_checksum)"

start_gateway "$gateway"
join_waitlist OLD@example.test
[[ "$(entry_count)" -eq 1 && "$(state_checksum)" == "$old_state" ]]
join_waitlist new@example.test
[[ "$(entry_count)" -eq 2 ]]
new_state="$(state_checksum)"

start_gateway "$old_gateway"
join_waitlist old@example.test
join_waitlist NEW@example.test
[[ "$(entry_count)" -eq 2 && "$(state_checksum)" == "$new_state" ]]
echo "Synthetic waitlist data survived the candidate upgrade and rollback."

export COOKIST_DEPLOYMENTS_ENABLED=true
export COOKIST_BILLING_ENABLED=true
export COOKIST_SELF_SERVICE_BILLING=true
export COOKIST_DEPLOYMENT_OWNER=synthetic-owner
export COOKIST_DEPLOYMENT_ACCESS_FILE=
export COOKIST_AWS_ACCOUNT_ID=000000000000
export COOKIST_STRIPE_MODE=test
export COOKIST_STRIPE_PRICE_ID=price_test_synthetic
export COOKIST_STRIPE_SECRET_KEY=sk_test_synthetic
export COOKIST_STRIPE_WEBHOOK_SECRET=whsec_synthetic

seed_deployment() {
  local id="$1" name="$2"
  jq -n --arg id "$id" --arg name "$name" \
    '{id:$id,name:$name,region:"us-west-2",status:"ready",createdAt:"2026-01-01T00:00:00Z"}' |
    "${compose[@]}" exec -T gateway sh -c \
      'umask 077; mkdir -p "/app/deployments/$1"; cat > "/app/deployments/$1/result.json"' sh "$id"
}

deployment_checksum() {
  "${compose[@]}" exec -T gateway sh -c \
    'find /app/deployments -type f -name result.json -exec sha256sum {} + | sort | sha256sum'
}

assert_deployments() {
  local expected="$1"
  curl --fail --silent --show-error --connect-timeout 2 --max-time 5 -H 'Authorization: Bearer synthetic-token' \
    http://127.0.0.1:18081/api/deployments |
    jq --exit-status --argjson expected "$expected" \
      '([.[].id] | sort) == ($expected | sort) and all(.[]; .status == "ready" and .tenantId == "owner")' >/dev/null
}

seed_billing() {
  local valid_until="$1"
  jq -n --argjson until "$valid_until" \
    '{customerId:"cus_test_synthetic",priceId:"price_test_synthetic",validUntil:$until,hasSubscription:true}' |
    "${compose[@]}" exec -T gateway sh -c \
      'umask 077; cat > "/app/deployments/.billing/test/$1.json"' sh "$tenant"
}

billing_checksum() {
  "${compose[@]}" exec -T gateway sh -c \
    'sha256sum "/app/deployments/.billing/test/$1.json"' sh "$tenant"
}

assert_billing() {
  local subscribed="$1"
  curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
    -H 'Authorization: Bearer synthetic-customer' http://127.0.0.1:18081/api/deployment-access |
    jq --exit-status --arg tenant "$tenant" --argjson subscribed "$subscribed" \
      '.tenantId == $tenant and .role == "customer_admin" and .subscribed == $subscribed and
       .canCreate == $subscribed and .canManageBilling == true and .canCheckout == false and
       .paymentRequired == ($subscribed | not)' >/dev/null
}

old_id=11111111111111111111111111111111
new_id=22222222222222222222222222222222
tenant="self-$(printf %s 'cognito:synthetic:customer' | sha256sum | cut -c1-56)"
start_gateway "$old_gateway" mock
seed_deployment "$old_id" 'Old release site'
assert_deployments "[\"$old_id\"]"
old_state="$(deployment_checksum)"
seed_billing 4102444800
assert_billing true
old_billing="$(billing_checksum)"

start_gateway "$gateway" mock
assert_deployments "[\"$old_id\"]"
[[ "$(deployment_checksum)" == "$old_state" ]]
assert_billing true
[[ "$(billing_checksum)" == "$old_billing" ]]
seed_deployment "$new_id" 'Candidate release site'
assert_deployments "[\"$old_id\",\"$new_id\"]"
new_state="$(deployment_checksum)"
seed_billing 1
assert_billing false
new_billing="$(billing_checksum)"

start_gateway "$old_gateway" mock
assert_deployments "[\"$old_id\",\"$new_id\"]"
[[ "$(deployment_checksum)" == "$new_state" ]]
assert_billing false
[[ "$(billing_checksum)" == "$new_billing" ]]
echo "Synthetic deployment and cached billing records remained readable and unchanged across upgrade and rollback."
