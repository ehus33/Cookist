#!/usr/bin/env bash
set -euo pipefail

revision="${1:?Supply the full commit SHA to deploy}"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full lowercase commit SHA." >&2
  exit 1
fi
branch="${2:-master}"
branch_ref="refs/heads/$branch"
git check-ref-format "$branch_ref" || { echo "Invalid staging branch." >&2; exit 1; }
export COOKIST_STAGING_AUTH_DOMAIN="${3:-${COOKIST_STAGING_AUTH_DOMAIN:-}}"
export COOKIST_STAGING_AUTH_CLIENT_ID="${4:-${COOKIST_STAGING_AUTH_CLIENT_ID:-}}"
export COOKIST_STAGING_AUTH_COOKIE_NAME="${5:-${COOKIST_STAGING_AUTH_COOKIE_NAME:-}}"
: "${COOKIST_STAGING_AUTH_DOMAIN:?Configure the existing staging Cognito managed-login domain}"
: "${COOKIST_STAGING_AUTH_CLIENT_ID:?Configure the existing staging Cognito app client ID}"
: "${COOKIST_STAGING_AUTH_COOKIE_NAME:?Configure the existing ALB session cookie name}"

exec 9>/run/lock/cookist-staging-deploy.lock
flock -n 9 || { echo "Another staging deployment is running." >&2; exit 1; }

root=/opt/cookist-staging
previous_source="$(readlink -f "$root/current")"
[[ -f "$previous_source/compose.yaml" ]] || { echo "Missing previous staging source." >&2; exit 1; }
previous_gateway="$(docker inspect --format '{{.Image}}' cookist-staging-gateway-1)"
previous_core="$(docker inspect --format '{{.Image}}' cookist-staging-core-1)"

export COMPOSE_DISABLE_ENV_FILE=1
export COMPOSE_PARALLEL_LIMIT=1
export COOKIST_HOST_PORT=8080
export COOKIST_AUTH_MODE=demo
export COOKIST_DEPLOYMENTS_ENABLED=false
export COOKIST_BILLING_ENABLED=false
export COOKIST_SELF_SERVICE_BILLING=false
export ALLOWED_ORIGINS=http://localhost:18080,http://127.0.0.1:18080,https://staging.trymachi.com

current_branch() {
  local result
  result="$(git ls-remote https://github.com/ehus33/Cookist.git "$branch_ref")" || return 1
  local sha="${result%%$'\t'*}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ && "$result" == "$sha"$'\t'"$branch_ref" ]] || return 1
  printf '%s' "$sha"
}

healthy() {
  local html css js
  local origin=https://staging.trymachi.com
  for attempt in {1..60}; do
    if curl --fail --silent http://127.0.0.1:8080/health | grep -q '"status":"ok"' &&
      html="$(curl --fail --silent --show-error -H "Origin: $origin" http://127.0.0.1:8080/)" &&
      css="$(printf '%s' "$html" | grep -oE 'href="/assets/[^"]+\.css"' | head -n 1 | cut -d'"' -f2)" &&
      js="$(printf '%s' "$html" | grep -oE 'src="/assets/[^"]+\.js"' | head -n 1 | cut -d'"' -f2)" &&
      [[ -n "$css" && -n "$js" ]] &&
      curl --fail --silent --show-error -H "Origin: $origin" --output /dev/null "http://127.0.0.1:8080$css" &&
      curl --fail --silent --show-error -H "Origin: $origin" --output /dev/null "http://127.0.0.1:8080$js"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

if ! branch_revision="$(current_branch)"; then
  echo "Could not determine the current staging branch revision." >&2
  exit 1
fi
if [[ "$branch_revision" != "$revision" ]]; then
  echo "Skipping stale staging revision $revision."
  exit 0
fi

source_dir="$root/source-$revision"
if [[ ! -d "$source_dir" ]]; then
  git clone --filter=blob:none --no-checkout https://github.com/ehus33/Cookist.git "$source_dir"
fi
git -C "$source_dir" fetch origin "$revision"
git -C "$source_dir" checkout --detach "$revision"
[[ "$(git -C "$source_dir" rev-parse HEAD)" == "$revision" ]]

docker image tag "$previous_gateway" cookist-staging-rollback-gateway:latest
docker image tag "$previous_core" cookist-staging-rollback-core:latest
ln -sfn "$previous_source" "$root/rollback"

completed=false
started=false
restore() {
  code=$?
  trap - EXIT
  if [[ "$completed" != true ]]; then
    echo "Restoring previous staging images." >&2
    if docker image tag "$previous_gateway" cookist-staging-gateway:latest &&
      docker image tag "$previous_core" cookist-staging-core:latest; then
      if [[ "$started" == true ]] &&
        { ! (cd "$previous_source" && docker compose -p cookist-staging up --no-build --detach) || ! healthy; }; then
        echo "Staging rollback failed; operator intervention is required." >&2
        code=1
      fi
    else
      echo "Could not restore staging image tags; operator intervention is required." >&2
      code=1
    fi
  fi
  exit "$code"
}
trap restore EXIT

cd "$source_dir"
docker compose -p cookist-staging build
if ! branch_revision="$(current_branch)"; then
  echo "Could not verify the current staging branch revision." >&2
  exit 1
fi
if [[ "$branch_revision" != "$revision" ]]; then
  echo "Skipping revision that became stale during the build."
  exit 0
fi
started=true
docker compose -p cookist-staging up --no-build --detach
if ! healthy; then
  docker compose -p cookist-staging ps
  docker compose -p cookist-staging logs --no-color
  echo "Staging health check failed." >&2
  exit 1
fi
ln -sfn "$source_dir" "$root/current"
completed=true
echo "Staging is healthy at revision $revision."
