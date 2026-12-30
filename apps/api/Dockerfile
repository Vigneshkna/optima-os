# syntax=docker/dockerfile:1.7
# Optima OS API — multi-arch (linux/amd64 + linux/arm64), non-root, no build step:
# Node.js 26 executes the TypeScript sources natively via type stripping.
# Build context: repository root.

ARG NODE_IMAGE=node:26-alpine
ARG PNPM_VERSION=10.18.3

FROM ${NODE_IMAGE} AS deps
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core-schema/package.json packages/core-schema/
COPY packages/privacy-router/package.json packages/privacy-router/
COPY packages/exporter/package.json packages/exporter/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @optima/api... --store-dir /pnpm/store

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787
WORKDIR /app
# Sources stay root-owned and read-only to the runtime user.
COPY --from=deps /app ./
COPY packages/core-schema/src packages/core-schema/src
COPY packages/core-schema/migrations packages/core-schema/migrations
COPY packages/privacy-router/src packages/privacy-router/src
COPY packages/exporter/src packages/exporter/src
COPY apps/api/src apps/api/src
# Mount point for the `audio_data` volume; a fresh named volume inherits this ownership.
RUN mkdir -p /data/audio/tmp && chown -R node:node /data/audio && chmod -R 700 /data/audio
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/api/src/server.ts"]
