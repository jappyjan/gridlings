FROM node:26-alpine AS base
WORKDIR /app
RUN npm install -g pnpm@11.27.0

FROM base AS build
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm typecheck && pnpm build && SLOW_MACHINE=4 pnpm test

FROM base AS packages
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY package.json ./
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
# No VOLUME for /backup: Docker would then make one that nobody looks after, and server/backup.ts could not tell.
RUN mkdir /data /backup && chown node:node /data /backup
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s CMD wget -qO- http://localhost:3000/healthz || exit 1
CMD ["node", "server/main.ts"]
