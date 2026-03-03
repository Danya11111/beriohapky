FROM node:20-slim AS frontend-build

WORKDIR /app/frontend
ENV npm_config_loglevel=error
ENV npm_config_update_notifier=false
ENV npm_config_fund=false

COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY frontend ./
RUN npm install --no-audit --no-fund @rollup/rollup-linux-x64-gnu
RUN npm run build

FROM node:20-slim AS backend-build

WORKDIR /app/backend
ENV npm_config_loglevel=error
ENV npm_config_update_notifier=false
ENV npm_config_fund=false

COPY backend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY backend ./
RUN npm run build

FROM node:20-slim

WORKDIR /app

ENV NODE_ENV=production

COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/package*.json ./
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/src/database/migrations ./dist/database/migrations
COPY --from=backend-build /app/backend/scripts ./scripts
# SECURITY: production image contains tests by design (post-deploy E2E). No secrets in layers.
COPY --from=backend-build /app/backend/tests ./tests
COPY --from=backend-build /app/backend/vitest.config.ts ./
COPY --from=backend-build /app/backend/src ./src
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

EXPOSE 3000

CMD ["node", "dist/index.js"]
