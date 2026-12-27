# One image for every install: nothing about a particular one is baked in, all
# settings are read when it starts (see .env.example). Debian rather than
# Alpine so the database tools below come from the database's own packages.
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 BUILD_STANDALONE=true
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM postgres:17-bookworm AS postgres

FROM node:24-bookworm-slim AS run
WORKDIR /app
# psql, pg_dump and pg_restore, for database updates and backups. From the
# same source as the database image, because their versions have to match.
COPY --from=postgres /usr/local/share/keyrings/postgres.gpg.asc /usr/local/share/keyrings/postgres.gpg.asc
COPY --from=postgres /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.list
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3800
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# The same image does every other job in docker-compose.yml: see docker/inkline.mjs
COPY --chown=node:node docker ./docker
COPY --chown=node:node scripts/users.mjs ./scripts/users.mjs
COPY --chown=node:node supabase/migrations ./migrations
COPY --chown=node:node vercel.json ./vercel.json
RUN chmod 755 docker/inkline.mjs && ln -s /app/docker/inkline.mjs /usr/local/bin/inkline
USER node
EXPOSE 3800
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
