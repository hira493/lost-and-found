# Image for the Lost and Found web app (Node.js).
# MongoDB is NOT inside this image - it runs in its own container (see compose.yaml).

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

# 5. The app listens on port 3000
ENV NODE_ENV=production
EXPOSE 3000

# 6. Command that runs when the container starts
CMD ["npm", "start"]
