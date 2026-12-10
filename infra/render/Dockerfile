# Hosted demo stand on Render (docs/ops/demo-hosting.md): one container runs migrations, the idempotent demo seed,
# then the API with the background workers inside (RUN_WORKERS=true). Plain Dockerfile without BuildKit mounts.
FROM node:22.22.0-alpine AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm exec turbo run build --filter=api... \
 && pnpm deploy --legacy --filter api /out/api \
 && cd /out/api && npx prisma generate

FROM node:22.22.0-alpine
ENV NODE_ENV=production
# Fonts for the generated demo photo captions (Cyrillic).
RUN apk add --no-cache fontconfig font-dejavu
WORKDIR /app
COPY --from=build --chown=node:node /out/api /app
COPY --chown=node:node infra/render/start.sh /app/start.sh
USER node
EXPOSE 3000
CMD ["sh", "/app/start.sh"]
