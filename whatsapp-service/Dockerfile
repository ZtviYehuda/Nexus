# ====================================================================
# Production Dockerfile for WhatsApp Gateway Daemon (Baileys)
# ====================================================================
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production || npm install --only=production

COPY . .

# Expose service port
EXPOSE 3001

ENV PORT=3001 \
    NODE_ENV=production

# Run as the image's unprivileged node user; it owns only the WhatsApp login folder.
RUN mkdir -p /app/whatsapp_auth && chown -R node:node /app/whatsapp_auth
USER node

CMD ["node", "server.js"]
