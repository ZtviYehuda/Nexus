# ====================================================================
# Standalone Dockerfile for Nexus Frontend (Direct Folder Build)
# ====================================================================
FROM node:20-alpine AS builder

WORKDIR /app

ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

COPY package*.json ./
RUN npm ci --legacy-peer-deps || npm install --legacy-peer-deps

COPY . ./
RUN npm run build

FROM nginx:alpine-slim

COPY --from=builder /app/dist /usr/share/nginx/html
COPY ../docker/nginx.conf /etc/nginx/conf.d/default.conf

# Run nginx as its own unprivileged user (it listens on 8080, no root needed).
# It must be able to write its cache, the pid file and the config rendered at start.
# Patch the base image's Alpine packages (e.g. busybox CVE-2026-140044) before the image is scanned.
RUN apk upgrade --no-cache \
    && chown -R nginx:nginx /var/cache/nginx /etc/nginx \
    && sed -i -e '/^user /d' -e 's,^pid .*;,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf
USER nginx

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
