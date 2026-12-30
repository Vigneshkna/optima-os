# syntax=docker/dockerfile:1.7
# Optima OS worker — multi-arch (linux/amd64 + linux/arm64), non-root, no build step.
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
COPY packages/providers/package.json packages/providers/
COPY apps/worker/package.json apps/worker/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @optima/worker... --store-dir /pnpm/store

FROM ${NODE_IMAGE} AS runtime
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY packages/core-schema/src packages/core-schema/src
COPY packages/core-schema/migrations packages/core-schema/migrations
COPY packages/privacy-router/src packages/privacy-router/src
COPY packages/providers/src packages/providers/src
COPY apps/worker/src apps/worker/src
USER node
CMD ["node", "apps/worker/src/main.ts"]
