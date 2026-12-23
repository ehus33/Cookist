#!/usr/bin/env bash
set -euo pipefail

revision="${1:?Supply the full commit SHA to deploy}"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full lowercase commit SHA." >&2
  exit 1
fi
: "${COOKIST_STAGING_AUTH_DOMAIN:?Configure the existing staging Cognito managed-login domain}"
: "${COOKIST_STAGING_AUTH_CLIENT_ID:?Configure the existing staging Cognito app client ID}"
: "${COOKIST_STAGING_AUTH_COOKIE_NAME:?Configure the existing ALB session cookie name}"

dnf install -y docker git
systemctl enable --now docker

install -d -m 755 /usr/local/lib/docker/cli-plugins
plugin=/usr/local/lib/docker/cli-plugins/docker-compose
curl --fail --location --silent --show-error \
  https://github.com/docker/compose/releases/download/v2.40.3/docker-compose-linux-x86_64 \
  -o "$plugin"
echo "dba9d98e1ba5bfe11d88c99b9bd32fc4a0624a30fafe68eea34d61a3e42fd372  $plugin" | sha256sum --check
chmod 755 "$plugin"
docker compose version

plugin=/usr/local/lib/docker/cli-plugins/docker-buildx
curl --fail --location --silent --show-error \
  https://github.com/docker/buildx/releases/download/v0.29.1/buildx-v0.29.1.linux-amd64 \
  -o "$plugin"
echo "7d2d7d6d4680aa349614965aaa33ccec43f1a9a21e908a5ce4cb6adfa5ad5141  $plugin" | sha256sum --check
chmod 755 "$plugin"
docker buildx version

if ! swapon --noheadings --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi
if swapon --noheadings --show=NAME | grep -Fxq /swapfile; then
  grep -Fqx '/swapfile none swap sw 0 0' /etc/fstab || printf '%s\n' '/swapfile none swap sw 0 0' >> /etc/fstab
fi

root=/opt/cookist-staging
install -d -m 755 "$root"
source_dir="$root/source-$revision"
if [[ ! -d "$source_dir" ]]; then
  git clone --filter=blob:none --no-checkout https://github.com/ehus33/Cookist.git "$source_dir"
fi
git -C "$source_dir" fetch origin "$revision"
git -C "$source_dir" checkout --detach "$revision"
[[ "$(git -C "$source_dir" rev-parse HEAD)" == "$revision" ]]

cd "$source_dir"
export COMPOSE_DISABLE_ENV_FILE=1
export COMPOSE_PARALLEL_LIMIT=1
export COOKIST_AUTH_MODE=demo
export COOKIST_DEPLOYMENTS_ENABLED=false
export COOKIST_BILLING_ENABLED=false
export COOKIST_SELF_SERVICE_BILLING=false
export ALLOWED_ORIGINS=http://localhost:18080,http://127.0.0.1:18080,https://staging.trymachi.com
docker compose -p cookist-staging up --build --detach

for attempt in {1..60}; do
  if curl --fail --silent http://127.0.0.1:8080/health | grep -q '"status":"ok"'; then
    origin=https://staging.trymachi.com
    html="$(curl --fail --silent --show-error -H "Origin: $origin" http://127.0.0.1:8080/)"
    css="$(printf '%s' "$html" | grep -oE 'href="/assets/[^"]+\.css"' | head -n 1 | cut -d'"' -f2)"
    js="$(printf '%s' "$html" | grep -oE 'src="/assets/[^"]+\.js"' | head -n 1 | cut -d'"' -f2)"
    curl --fail --silent --show-error -H "Origin: $origin" --output /dev/null "http://127.0.0.1:8080$css"
    curl --fail --silent --show-error -H "Origin: $origin" --output /dev/null "http://127.0.0.1:8080$js"
    ln -sfn "$source_dir" "$root/current"
    echo "Staging is healthy at revision $revision."
    exit 0
  fi
  sleep 2
done
docker compose -p cookist-staging ps
docker compose -p cookist-staging logs --no-color
exit 1
