#!/usr/bin/env bash
set -euo pipefail

revision="${REVISION:?A full Git revision is required}"
run_id="${GITHUB_RUN_ID:?A GitHub run ID is required}"
run_attempt="${GITHUB_RUN_ATTEMPT:?A GitHub run attempt is required}"
ci_run_id="${CI_RUN_ID:?A successful CI run ID is required}"
ci_run_attempt="${CI_RUN_ATTEMPT:?A successful CI run attempt is required}"
issuer="${CANDIDATE_COGNITO_ISSUER:?A Cognito issuer is required}"
client_id="${CANDIDATE_COGNITO_CLIENT_ID:?A Cognito client ID is required}"
domain="${CANDIDATE_COGNITO_DOMAIN:?A Cognito domain is required}"
rollback_baseline="${ROLLBACK_BASE_REVISION:?A rollback baseline revision is required}"
output="${RUNNER_TEMP:?A runner temporary directory is required}/cookist-candidate"

[[ "$revision" =~ ^[0-9a-f]{40}$ && "$run_id" =~ ^[0-9]+$ && "$run_attempt" =~ ^[0-9]+$ ]]
[[ "$ci_run_id" =~ ^[0-9]+$ && "$ci_run_attempt" =~ ^[0-9]+$ ]]
[[ "$rollback_baseline" =~ ^[0-9a-f]{40}$ ]]
[[ "$issuer" =~ ^https://cognito-idp\.[a-z0-9-]+\.amazonaws\.com/[a-z0-9-]+_[A-Za-z0-9]+$ ]]
[[ "$client_id" =~ ^[A-Za-z0-9]+$ ]]
[[ "$domain" =~ ^https://[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$ ]]
[[ "$(git rev-parse HEAD)" == "$revision" ]]

tag="$revision-$run_id-$run_attempt"
gateway="cookist-candidate-gateway:$tag"
core="cookist-candidate-core:$tag"
project="cookist-candidate-$run_id-$run_attempt"
override="$RUNNER_TEMP/cookist-candidate-compose.yaml"
mkdir -p "$output"
printf 'services:\n  gateway:\n    image: %s\n  core:\n    image: %s\n' "$gateway" "$core" > "$override"

export COMPOSE_DISABLE_ENV_FILE=1
export COOKIST_HOST_PORT=18080
export COOKIST_AUTH_MODE=cognito
export COOKIST_COGNITO_ISSUER="$issuer"
export COOKIST_COGNITO_CLIENT_IDS="$client_id"
export COOKIST_DEPLOYMENTS_ENABLED=false
export COOKIST_BILLING_ENABLED=false
export COOKIST_SELF_SERVICE_BILLING=false
export ALLOWED_ORIGINS=http://127.0.0.1:18080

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

docker build --platform linux/amd64 --label "org.opencontainers.image.revision=$revision" \
  --build-arg VITE_AUTH_MODE=cognito \
  --build-arg "VITE_COGNITO_ISSUER=$issuer" \
  --build-arg "VITE_COGNITO_CLIENT_ID=$client_id" \
  --build-arg "VITE_COGNITO_DOMAIN=$domain" \
  --build-arg VITE_COGNITO_SIGNUP_ENABLED=false \
  --build-arg VITE_LAUNCH_GATE_ENABLED=true \
  -t "$gateway" -f services/gateway/Dockerfile .
docker build --platform linux/amd64 --label "org.opencontainers.image.revision=$revision" \
  -t "$core" -f services/core/Dockerfile .

"${compose[@]}" up --no-build --detach
ready=false
for attempt in {1..60}; do
  if curl --silent --fail http://127.0.0.1:18080/health | jq --exit-status '.status == "ok"' >/dev/null; then
    ready=true
    break
  fi
  sleep 2
done
if [[ "$ready" != true ]]; then
  "${compose[@]}" ps
  "${compose[@]}" logs --no-color
  echo "Candidate health check failed." >&2
  exit 1
fi

origin=http://127.0.0.1:18080
curl --fail --silent --show-error -H "Origin: $origin" "$origin/" > "$output/home.html"
css="$(grep -oE 'href="/assets/[^"]+\.css"' "$output/home.html" | head -n 1 | cut -d'"' -f2)"
js="$(grep -oE 'src="/assets/[^"]+\.js"' "$output/home.html" | head -n 1 | cut -d'"' -f2)"
[[ -n "$css" && -n "$js" ]]
curl --fail --silent --show-error -H "Origin: $origin" "$origin$css" > /dev/null
curl --fail --silent --show-error -H "Origin: $origin" "$origin$js" > "$output/app.js"
grep -Fq "$issuer" "$output/app.js"
grep -Fq "$client_id" "$output/app.js"
grep -Fq "$domain" "$output/app.js"
[[ "$(curl --silent --output /dev/null --write-out '%{http_code}' "$origin/api/me")" == 401 ]]

export CANDIDATE_GATEWAY_IMAGE="$gateway"
export CANDIDATE_CORE_IMAGE="$core"
bash deploy/production/test-waitlist-rollback.sh

gateway_id="$(docker image inspect --format '{{.Id}}' "$gateway")"
core_id="$(docker image inspect --format '{{.Id}}' "$core")"
docker save --output "$output/images.tar" "$gateway" "$core"
docker load --input "$output/images.tar"
[[ "$(docker image inspect --format '{{.Id}}' "$gateway")" == "$gateway_id" ]]
[[ "$(docker image inspect --format '{{.Id}}' "$core")" == "$core_id" ]]
(
  cd "$output"
  sha256sum images.tar > images.sha256
)
jq -n --arg revision "$revision" --arg ci_run_id "$ci_run_id" --arg ci_run_attempt "$ci_run_attempt" \
  --arg rollback_baseline "$rollback_baseline" \
  --arg issuer "$issuer" --arg client_id "$client_id" --arg domain "$domain" \
  --arg gateway "$gateway" --arg gateway_id "$gateway_id" \
  --arg core "$core" --arg core_id "$core_id" \
  '{revision:$revision, ciRunId:$ci_run_id, ciRunAttempt:$ci_run_attempt, waitlistRollbackBaseline:$rollback_baseline, platform:"linux/amd64", cognito:{issuer:$issuer,clientId:$client_id,domain:$domain,signupEnabled:false}, launchGateEnabled:true, gateway:{tag:$gateway,id:$gateway_id}, core:{tag:$core,id:$core_id}}' \
  > "$output/manifest.json"
