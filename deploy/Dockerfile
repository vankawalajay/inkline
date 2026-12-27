# The free-cloud deploy tool: docs/deploy-free-cloud.md. Built from the repo root:
#   docker build -f deploy/Dockerfile -t inkline-deploy .
FROM postgres:17-bookworm AS postgres

FROM node:24-bookworm-slim
# psql and pg_dump from the database's own packages, as in the app image.
COPY --from=postgres /usr/local/share/keyrings/postgres.gpg.asc /usr/local/share/keyrings/postgres.gpg.asc
COPY --from=postgres /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.list
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 && rm -rf /var/lib/apt/lists/* \
  && npm install -g vercel@69.4.0 && npm cache clean --force
WORKDIR /app
# What Vercel builds: the app's own files.
COPY . ./source
RUN rm -rf source/docker source/deploy source/docs source/supabase
COPY docker/database.mjs docker/config.mjs ./docker/
COPY scripts/users.mjs ./scripts/users.mjs
COPY supabase/migrations ./migrations
COPY deploy/cloud.mjs ./deploy/cloud.mjs
ENV MIGRATIONS_DIR=/app/migrations
WORKDIR /work
ENTRYPOINT ["node", "/app/deploy/cloud.mjs"]
