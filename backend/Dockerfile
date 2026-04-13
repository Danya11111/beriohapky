# Backend + optional embedded Mini App (see targets below).
# Targets (set BACKEND_DOCKER_TARGET in compose or `docker build --target …`):
#   production               — backend + Vite-built Mini App under /app/frontend/dist (default).
#   production-backend-only  — backend only; skips frontend build (faster rollouts). SPA must be served from WEBAPP_URL / CDN, not from this container root.
#
# Build from repo root: docker compose build backend

FROM node:20-slim AS frontend-build

WORKDIR /app/frontend
ENV npm_config_loglevel=warn
ENV npm_config_update_notifier=false
ENV npm_config_fund=false

COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund --include=optional

COPY frontend ./
RUN npm run build

FROM node:20-slim AS backend-build

WORKDIR /app/backend
ENV npm_config_loglevel=warn
ENV npm_config_update_notifier=false
ENV npm_config_fund=false

COPY backend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY backend ./
RUN npm run build

# ---------------------------------------------------------------------------
# Runtime: full stack (API + embedded Mini App static files)
# ---------------------------------------------------------------------------
FROM node:20-slim AS production

WORKDIR /app
ENV NODE_ENV=production

COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/package*.json ./
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/src/database/migrations ./dist/database/migrations
COPY --from=backend-build /app/backend/vitest.config.ts ./
COPY --from=backend-build /app/backend/src ./src
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

EXPOSE 3000
CMD ["node", "dist/index.js"]

# ---------------------------------------------------------------------------
# Runtime: API only (no frontend-build stage — skips Vite entirely)
# ---------------------------------------------------------------------------
FROM node:20-slim AS production-backend-only

WORKDIR /app
ENV NODE_ENV=production

COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/package*.json ./
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/src/database/migrations ./dist/database/migrations
COPY --from=backend-build /app/backend/vitest.config.ts ./
COPY --from=backend-build /app/backend/src ./src

EXPOSE 3000
CMD ["node", "dist/index.js"]
