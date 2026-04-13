# Backend deploy (Docker Compose)

## Default image (`production`)

Full image: Node API **and** Vite-built Mini App under `/app/frontend/dist` (Express serves it when the folder exists).

```bash
# From repo root on the server
export BACKEND_DOCKER_TARGET=production   # optional; this is the default
docker compose --progress=plain build backend
docker compose up -d --force-recreate backend
```

Use this after **frontend** changes, or when users open the Mini App from the same origin as the API and rely on embedded static files.

## Backend-only image (`production-backend-only`)

Skips the entire **frontend-build** stage (no `npm ci` / `vite build` in Docker). Fast path for API/Telegram-only fixes (e.g. proxy transport).

```bash
chmod +x scripts/deploy-backend.sh   # once
./scripts/deploy-backend.sh
```

Or manually:

```bash
export BACKEND_DOCKER_TARGET=production-backend-only
docker compose --progress=plain build backend
docker compose up -d --no-deps --force-recreate backend
```

**Trade-off:** the container will not contain `./frontend/dist`. `WEBAPP_URL` / hosting must point to a place that still serves the SPA (another deploy, CDN, or run a full `production` build when the UI changes).

## Verify the image actually changed

```bash
docker compose images backend
docker inspect "$(docker compose ps -q backend)" --format '{{.Created}} {{.Config.Image}}'
```

## Telegram Bot API proxy after deploy

With `TELEGRAM_BOT_API_PROXY` or `TELEGRAM_PROXY_URL` set in `backend/.env`, logs on startup must include:

- `[Startup] Telegram Bot API HTTP path` with `transport: "proxied"` and `proxyHost` / `proxyPort` (no secrets).
- `[TelegramClient] custom proxy agent enabled for Bot API requests`

Direct mode shows `transport: "direct"`.

```bash
docker compose logs backend | grep -E 'Telegram Bot API HTTP path|TelegramClient'
```

## Rollup / Vite in Docker

The image runs `npm ci --include=optional` in the frontend stage. The repo declares `optionalDependencies.@rollup/rollup-linux-x64-gnu` so the native Rollup binary is installed on Linux without ad-hoc `npm install` steps during the build.
