# ====================================================================
# Production Multi-Stage Dockerfile for Nexus Frontend (React 19 + Vite)
# Produces an ultra-lightweight Nginx container (~25MB) for GCP Cloud Run
# ====================================================================

# --- Stage 1: Build the Vite production assets ---
FROM node:20-alpine AS builder

WORKDIR /app

# Accept API URL build argument
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

# Copy package descriptors first to leverage Docker layer caching
COPY ["frontend/package*.json", "./"]

RUN npm ci --legacy-peer-deps || npm install --legacy-peer-deps

# Copy frontend source code
COPY ["frontend/", "./"]

# Build production bundle
RUN npm run build

# --- Stage 2: Serve with lightweight Nginx web server ---
FROM nginx:alpine-slim

# Copy compiled assets from builder
COPY --from=builder /app/dist /usr/share/nginx/html

# The nginx image renders *.template files when the container starts.
# BACKEND_URL: the address of the API, without a trailing slash.
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/api_proxy.conf.template /etc/nginx/templates/api_proxy.conf.template
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    BACKEND_URL=http://backend:5000

# Run nginx as its own unprivileged user (it listens on 8080, no root needed).
# It must be able to write its cache, the pid file and the config rendered at start.
# Patch the base image's Alpine packages (e.g. busybox CVE-2026-140044) before the image is scanned.
RUN apk upgrade --no-cache \
    && chown -R nginx:nginx /var/cache/nginx /etc/nginx \
    && sed -i -e '/^user /d' -e 's,^pid .*;,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf
USER nginx

# Expose standard Cloud Run port
EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
