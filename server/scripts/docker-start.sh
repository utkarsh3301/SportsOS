#!/bin/sh
# Container entrypoint. Without DATABASE_URL, start a local Postgres inside the
# container so the demo runs with no extra Railway services. Its data resets on redeploy.
set -e

if [ -z "$DATABASE_URL" ]; then
  PGBIN=$(ls -d /usr/lib/postgresql/*/bin | head -n 1)
  PGDATA=/var/lib/postgresql/sportsos-demo
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    mkdir -p "$PGDATA"
    chown postgres:postgres "$PGDATA"
    runuser -u postgres -- "$PGBIN/initdb" -D "$PGDATA" -U postgres --auth=trust > /dev/null
  fi
  mkdir -p /var/run/postgresql
  chown postgres:postgres /var/run/postgresql
  runuser -u postgres -- "$PGBIN/pg_ctl" -D "$PGDATA" -l "$PGDATA/server.log" \
    -o "-c listen_addresses=127.0.0.1 -p 5432" -w start
  runuser -u postgres -- "$PGBIN/createdb" -h 127.0.0.1 -U postgres sportsos 2> /dev/null || true
  export DATABASE_URL="postgresql://postgres@127.0.0.1:5432/sportsos"
  echo "DATABASE_URL not set. Using the built-in demo database."
fi

exec node node_modules/tsx/dist/cli.mjs scripts/start-prod.ts
