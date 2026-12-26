#!/bin/sh
set -e

if [ "$1" = "node" ] && [ "$2" = "server.js" ]; then
  if [ "${SKIP_DB_MIGRATE:-false}" = "true" ]; then
    echo "[entrypoint] SKIP_DB_MIGRATE=true — skipping database migrations."
  else
    echo "[entrypoint] Running database migrations..."
    node /app/scripts/migrate.js
  fi
fi

exec "$@"
