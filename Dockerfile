# F5.1 production image. One build for everything:
#   target `app`  → api, worker and the one-shot migrate job (Node + Playwright's Chromium)
#   target `web`  → Caddy serving the built Angular app and proxying /api to the api container
# Built on the VPS by deploy/deploy.sh; see docs/DEPLOY.md.

FROM mcr.microsoft.com/playwright:v1.65.0-noble AS app
ENV CI=true PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@12.18.0
WORKDIR /app

# Dependencies first, so a code-only change reuses this layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY libs/db/package.json libs/db/
COPY libs/shared/package.json libs/shared/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build:shared \
 && pnpm --filter @apartment-hunter/db build \
 && pnpm --filter @apartment-hunter/api build \
 && pnpm --filter @apartment-hunter/worker build \
 && pnpm --filter @apartment-hunter/web build

# Encrypted PDFs and apply screenshots live on a volume mounted here.
RUN mkdir -p /data/uploads && chown -R pwuser:pwuser /data
ENV NODE_ENV=production UPLOADS_DIR=/data/uploads PORT=3000
USER pwuser
CMD ["node", "apps/api/dist/main.js"]

FROM caddy:2.10-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=app /app/apps/web/dist/web/browser /srv/web
