#!/usr/bin/env bash
# Fast backend-only rollout: skips the frontend-build Docker stage (no Vite).
# Use when Mini App is served from WEBAPP_URL / external static hosting, or when you only need API + Telegram bot updates.
set -euo pipefail

cd "$(dirname "$0")/.."

export BACKEND_DOCKER_TARGET="${BACKEND_DOCKER_TARGET:-production-backend-only}"

echo "==> deploy-backend: BACKEND_DOCKER_TARGET=${BACKEND_DOCKER_TARGET}"
echo "==> docker compose build backend (plain progress)"
docker compose --progress=plain build backend

echo "==> docker compose up -d (backend only, no postgres/redis cycle)"
docker compose up -d --no-deps --force-recreate --remove-orphans backend

echo "==> done. Tip: docker compose images backend && docker compose logs --tail=80 backend"
