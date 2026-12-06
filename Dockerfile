# Over-Loop in one container (one Render service): Next.js website on $PORT, with the
# Go API (127.0.0.1:8080) and Rust vision service (127.0.0.1:8090) running beside it.
# The browser only talks to the website; Next rewrites /api/v1/* to the API.

# ---- Go API ----
FROM golang:1.25-alpine AS api
WORKDIR /src
COPY services/api/go.mod services/api/go.sum ./
RUN go mod download
COPY services/api/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api

# ---- Rust vision ----
FROM rust:1-slim-bookworm AS vision
WORKDIR /src
COPY services/vision/Cargo.toml services/vision/Cargo.lock ./
COPY services/vision/src ./src
RUN cargo build --release --locked

# ---- Next.js (standalone) ----
FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
# NEXT_PUBLIC_* values are baked into the browser bundle at build time (Render passes env vars as build args).
ARG NEXT_PUBLIC_AUTH_MODE=supabase
ARG NEXT_PUBLIC_SUPABASE_URL=""
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=""
ARG NEXT_PUBLIC_SITE_URL=""
ENV NEXT_PUBLIC_AUTH_MODE=$NEXT_PUBLIC_AUTH_MODE \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_API_URL="" \
    NEXT_OUTPUT=standalone \
    API_PROXY_TARGET=http://127.0.0.1:8080 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build \
 && cp -r public .next/standalone/ \
 && cp -r .next/static .next/standalone/.next/

# ---- runtime ----
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tzdata python3 python3-venv python3-numpy python3-rasterio python3-pil \
 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv --system-site-packages /opt/dfire-venv \
 && /opt/dfire-venv/bin/pip install --no-cache-dir onnxruntime==1.23.2
WORKDIR /app
COPY --from=api /out/api /app/bin/api
COPY --from=vision /src/target/release/ecocycle-vision /app/bin/vision
COPY --chown=node:node --from=web /app/.next/standalone /app/web
COPY deploy/start.sh /app/start.sh
COPY services/thai-ai/sentinel_change.py /app/sentinel_change.py
COPY services/dfire/image_merged.onnx /app/image_merged.onnx
COPY services/dfire/infer.py /app/dfire_infer.py
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    API_URL_INTERNAL=http://127.0.0.1:8080
USER node
EXPOSE 10000
CMD ["/app/start.sh"]
