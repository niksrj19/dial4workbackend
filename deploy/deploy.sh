#!/usr/bin/env bash
# Generic: deploys one compose service to an image tag, waits until it is healthy, and rolls
# back to the previous tag if it isn't. Works for any project whose compose.yml uses
#   image: ...:${<SERVICE>_TAG:-latest}      (service "api" → API_TAG, "worker" → WORKER_TAG, ...)
# and keeps the tags in .env next to it. Called by CI over SSH; also safe to run by hand:
#
#   ./deploy.sh api 3f2c1ab      # deploy that commit's image
#   ./deploy.sh api <old-sha>    # manual rollback
set -euo pipefail
cd "$(dirname "$0")"

svc="${1:?usage: deploy.sh <service> <tag>}"
tag="${2:?usage: deploy.sh <service> <tag>}"
if ! docker compose config --services | grep -qx "$svc"; then
  echo "unknown service: $svc (not in compose.yml)" >&2
  exit 2
fi
var="$(printf '%s' "$svc" | tr '[:lower:]-' '[:upper:]_')_TAG"

prev=$(grep -E "^${var}=" .env | tail -1 | cut -d= -f2- || true)
prev="${prev:-latest}"

set_tag() {
  if grep -qE "^${var}=" .env; then sed -i "s|^${var}=.*|${var}=$1|" .env; else echo "${var}=$1" >> .env; fi
}

echo "deploy: ${svc} ${prev} → ${tag}"
set_tag "$tag"
if ! docker compose pull "$svc"; then
  echo "deploy: could not pull image for ${svc}:${tag}" >&2
  set_tag "$prev"
  exit 1
fi
docker compose up -d --no-deps "$svc"

cid=$(docker compose ps -q "$svc")
for _ in $(seq 1 60); do   # up to ~5 minutes (a first API start runs migrations)
  status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || echo starting)
  if [ "$status" = "healthy" ]; then
    echo "deploy: ${svc}:${tag} is healthy"
    docker image prune -f >/dev/null || true
    exit 0
  fi
  if [ "$status" = "unhealthy" ] || [ "$status" = "exited" ]; then break; fi
  sleep 5
done

echo "deploy: ${svc}:${tag} did not become healthy — rolling back to ${prev}" >&2
docker compose logs --tail=100 "$svc" >&2 || true
set_tag "$prev"
docker compose up -d --no-deps "$svc"
exit 1
