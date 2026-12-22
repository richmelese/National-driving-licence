# Build context: repository root.  docker build -f apps/backend/Dockerfile .
FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/backend apps/backend
RUN npm run build -w @dms/shared && npm run build -w @dms/backend

# One-shot job: applies pending database migrations (never `migrate dev` in production).
FROM build AS migrate
WORKDIR /app/apps/backend
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:22-alpine AS runtime
# Chromium renders the licence card PDF (puppeteer-core). Card fonts are embedded from assets/card;
# Liberation fonts are only the Latin fallback.
RUN apk add --no-cache openssl tini chromium nss freetype harfbuzz ca-certificates font-liberation
ENV NODE_ENV=production \
    CHROME_PATH=/usr/bin/chromium-browser \
    PUPPETEER_NO_SANDBOX=true \
    XDG_CONFIG_HOME=/tmp/.chromium \
    XDG_CACHE_HOME=/tmp/.chromium \
    STORAGE_DIR=/app/apps/backend/storage
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
RUN npm ci --omit=dev --no-audit --no-fund -w @dms/backend -w @dms/shared && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/node_modules/.prisma node_modules/.prisma
COPY --from=build /app/apps/backend/dist apps/backend/dist
COPY --from=build /app/apps/backend/prisma/schema.prisma apps/backend/prisma/schema.prisma
COPY apps/backend/scripts apps/backend/scripts
COPY apps/backend/assets apps/backend/assets
WORKDIR /app/apps/backend
RUN mkdir -p keys storage && chown -R node:node keys storage
USER node
EXPOSE 4500
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4500/api/v1/health/ready || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
