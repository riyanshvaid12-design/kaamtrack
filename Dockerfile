# KaamTrack — one image: builds the React app, then runs the shared Node server.
# No API keys or secrets are needed at build or run time.

# ---- 1. build the web app ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
# the app imports the shared ledger rules from server/
COPY server ./server
RUN npm run build

# ---- 2. run the server ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HTTPS_PORT=3443 \
    DATA_DIR=/app/data \
    IN_DOCKER=1 \
    TZ=Asia/Kolkata
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
# the server shares the ledger rules and seed data with the app
COPY src ./src
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 3000 3443
# Data lives in /app/data. No VOLUME line here on purpose: Railway refuses Dockerfiles that have one.
# docker compose mounts its named volume there; on Railway, attach a Volume at /app/data.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "server/index.js"]
