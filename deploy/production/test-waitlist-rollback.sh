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

export COOKIST_HOST_PORT=18081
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
  local image="$1" ready=false
  printf 'services:\n  gateway:\n    image: %s\n  core:\n    image: %s\n' "$image" "$core" > "$override"
  "${compose[@]}" up --no-build --detach
  for attempt in {1..60}; do
    if curl --silent --fail http://127.0.0.1:18081/health | jq --exit-status '.status == "ok"' >/dev/null; then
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
    curl --fail --silent --show-error -X POST -H 'Origin: https://waitlist.example.test' \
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
