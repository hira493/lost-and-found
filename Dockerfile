# Image for the CampusFind web app (Node.js).
# MongoDB is NOT inside this image - it runs in its own container (compose.yaml)
# or its own pod (k8s/mongo.yaml).

# 1. Start from a small official Node.js image
FROM node:22-alpine

# 2. All following commands run inside /app in the container
WORKDIR /app

# 3. Copy only the package files first and install dependencies
#    (Docker caches this layer, so rebuilds are fast when only code changes)
COPY package*.json ./
RUN npm ci --omit=dev

# 4. Copy the application code
COPY server.js ./
COPY public ./public

# 5. Security: run as the built-in unprivileged "node" user, not root
USER node

# 6. The app listens on port 3000
ENV NODE_ENV=production
EXPOSE 3000

# 7. Docker marks the container unhealthy if /healthz stops answering
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

# 8. Start node directly so it receives the stop signal (graceful shutdown)
CMD ["node", "server.js"]
