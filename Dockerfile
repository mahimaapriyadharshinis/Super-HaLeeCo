FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/package.json
COPY server/package.json server/package.json
RUN npm ci
COPY client client
COPY server server
RUN npm run build -w client
RUN npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5174
# codeforcesClient.js shells out to curl to get past Cloudflare (Node's own
# fetch and headless Chromium are both blocked there) — node:22-slim doesn't
# ship it by default.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*

# Litestream continuously streams the SQLite WAL to an S3-compatible bucket
# and restores from it on startup — this is what makes flashcards.db survive
# a redeploy/restart on a host with no persistent disk (e.g. Render free
# tier). No-ops if LITESTREAM_REPLICA_URL isn't set, see docker-entrypoint.sh.
RUN curl -fsSL https://github.com/benbjohnson/litestream/releases/download/v0.5.17/litestream-0.5.17-linux-x86_64.tar.gz \
    | tar -xz -C /usr/local/bin litestream

COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server server
COPY --from=build /app/client/dist client/dist
COPY package.json package-lock.json ./
COPY litestream.yml docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh && mkdir -p /app/server && chown -R node:node /app

USER node
EXPOSE 5174
ENTRYPOINT ["./docker-entrypoint.sh"]
