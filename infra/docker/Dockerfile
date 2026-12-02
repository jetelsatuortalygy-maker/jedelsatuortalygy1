# syntax=docker/dockerfile:1.7
# One build for the whole platform (docs/ops/deploy.md):
#   target `app`   — API, background worker, migrations and demo seed (same image, different command);
#   target `caddy` — HTTPS front: the built site and admin panel as static files + reverse proxy to the API.
#
# Behind a corporate TLS-inspecting proxy pass its CA as a build secret (optional, never stored in the image):
#   docker build --secret id=extra_ca,src=/path/to/ca.crt ...

ARG NODE_IMAGE=node:22.22.0-alpine
ARG CADDY_IMAGE=caddy:2.10.2-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# ── build everything once ────────────────────────────────────────────────────
FROM base AS build
COPY . .
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    pnpm install --frozen-lockfile \
 && pnpm build \
 && pnpm deploy --legacy --filter api /out/api \
 && cd /out/api && npx prisma generate

# ── API / worker / migrations ────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS app
ARG APP_VERSION=0.0.0
ENV NODE_ENV=production APP_VERSION=${APP_VERSION}
WORKDIR /app
COPY --from=build --chown=node:node /out/api /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]

# ── HTTPS front with the static site and admin panel ─────────────────────────
FROM ${CADDY_IMAGE} AS caddy
COPY --from=build /repo/apps/web/dist /srv/web
COPY --from=build /repo/apps/admin/dist /srv/admin
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
