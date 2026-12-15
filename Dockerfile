# Stage 1: Build pure static React 19 SPA
FROM docker.io/library/node:24-alpine AS frontend
WORKDIR /src/web
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY api /src/api
COPY web ./
RUN pnpm run generate:api && pnpm run build

# Stage 2: Build static Go 1.27 binary with embedded SPA assets
FROM docker.io/library/golang:1.27-alpine AS backend
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server ./
COPY --from=frontend /src/server/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /out/noel-psc ./cmd/noel-psc \
    && mkdir -p /out/data && chown 1000:1000 /out/data

# Stage 3: Hardened scratch runtime (non-root, read-only rootfs compatible)
FROM scratch
ENV TZ=Asia/Shanghai LISTEN_ADDR=:8080 DATA_DIR=/data GOMEMLIMIT=192MiB
COPY --from=backend /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=backend /out/noel-psc /noel-psc
COPY --from=backend --chown=1000:1000 /out/data /data
USER 1000:1000
WORKDIR /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["/noel-psc", "healthcheck"]
ENTRYPOINT ["/noel-psc"]
