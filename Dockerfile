FROM node:22-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATABASE_PATH=/data/bakshatzim.db PORT=3000
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
# exec so Node is PID 1's direct process and receives SIGTERM for a clean shutdown
CMD ["sh", "-c", "npx tsx scripts/migrate.ts && exec ./node_modules/.bin/next start"]
