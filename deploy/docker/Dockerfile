# syntax=docker/dockerfile:1.29

# Global ARG -- must be before any FROM. Alpine default: fewer OS-package CVEs
# than slim. Override to the slim digest for the -debian variant.
ARG RUNTIME_IMAGE=oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645

# Deps stage -- all deps (dev + prod) for the builder. Cache-mount accelerates rebuilds.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS deps
WORKDIR /app
COPY package.json bun.lock* ./
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=locked \
    bun install --frozen-lockfile

# Build stage -- reuses deps, produces dist/.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG DIGARR_GIT_SHA=dev
ARG DIGARR_CHANNEL=local
ENV DIGARR_GIT_SHA=${DIGARR_GIT_SHA}
ENV DIGARR_CHANNEL=${DIGARR_CHANNEL}
ENV NODE_ENV=production
RUN bun run build

# Deps-prod stage -- production-only deps, shared cache id.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS deps-prod
WORKDIR /app
COPY package.json bun.lock* ./
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=locked \
    bun install --frozen-lockfile --production

# Runtime stage -- defaults to alpine; override RUNTIME_IMAGE for the slim/debian variant.
# checkov:skip=CKV_DOCKER_7: Default and release override runtime images are version-and-digest pinned.
FROM ${RUNTIME_IMAGE}

# The app never needs privilege elevation; dropping setuid/setgid bits removes the
# mount/su paths that unfixed util-linux CVEs could reach (#863).
RUN if [ -f /etc/alpine-release ]; then \
    apk upgrade --no-cache; \
    elif [ -f /etc/debian_version ]; then \
    apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y && \
    rm -rf /var/lib/apt/lists/*; \
    fi && \
    find / -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod a-s {} +

# The backend bundle retains custom process.env reads, so preserve the build
# identity in the runtime image as well as the builder stage.
ARG DIGARR_GIT_SHA=dev
ARG DIGARR_CHANNEL=local
ENV DIGARR_GIT_SHA=${DIGARR_GIT_SHA}
ENV DIGARR_CHANNEL=${DIGARR_CHANNEL}

LABEL org.opencontainers.image.source="https://github.com/iuliandita/digarr"
LABEL org.opencontainers.image.licenses="MIT"
LABEL org.opencontainers.image.title="digarr"
LABEL org.opencontainers.image.description="Music discovery and recommendation pipeline"
LABEL org.opencontainers.image.vendor="iuliandita"

WORKDIR /app

# Non-root user (bun base image ships with bun:bun at UID/GID 1000)

COPY --from=deps-prod /app/package.json /app/bun.lock ./
# Everything except PGlite is inlined by the bun build (see the build script's --external).
COPY --from=deps-prod /app/node_modules/@electric-sql/pglite ./node_modules/@electric-sql/pglite
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY deploy/docker/healthcheck.sh /app/healthcheck.sh
RUN test -s /app/dist/scripts/rotate-encryption-key.js && \
    test -s /app/dist/scripts/forget-unreadable-credentials.js && \
    test -s /app/dist/scripts/prepare-rollback-backup.js && \
    test -s /app/dist/scripts/recover-oidc-binding.js && \
    chmod +x /app/healthcheck.sh

RUN mkdir -p /app/backups /app/data && chown bun:bun /app/backups /app/data
VOLUME ["/app/backups", "/app/data"]
ENV DB_PATH=/app/data

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["/app/healthcheck.sh"]

USER bun
CMD ["bun", "dist/server/index.js"]
