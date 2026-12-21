#!/usr/bin/env bash
set -euo pipefail

revision="${1:?Supply the full commit SHA to deploy}"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full lowercase commit SHA." >&2
  exit 1
fi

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

current_master() {
  local result
  result="$(git ls-remote https://github.com/ehus33/Cookist.git refs/heads/master | cut -f1)" || return 1
  [[ "$result" =~ ^[0-9a-f]{40}$ ]] || return 1
  printf '%s' "$result"
}

healthy() {
  for attempt in {1..60}; do
    if curl --fail --silent http://127.0.0.1:8080/health | grep -q '"status":"ok"' &&
      curl --fail --silent --show-error --output /dev/null http://127.0.0.1:8080/; then
      return 0
    fi
    sleep 2
  done
  return 1
}

if ! master_revision="$(current_master)"; then
  echo "Could not determine the current master revision." >&2
  exit 1
fi
if [[ "$master_revision" != "$revision" ]]; then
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
if ! master_revision="$(current_master)"; then
  echo "Could not verify the current master revision." >&2
  exit 1
fi
if [[ "$master_revision" != "$revision" ]]; then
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
