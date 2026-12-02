#!/bin/sh
set -e

export HALEECO_DB_PATH="${HALEECO_DB_PATH:-/app/server/flashcards.db}"

if [ -n "$LITESTREAM_REPLICA_URL" ]; then
  if [ ! -f "$HALEECO_DB_PATH" ]; then
    echo "No local database — restoring $HALEECO_DB_PATH from $LITESTREAM_REPLICA_URL if a backup exists..."
    litestream restore -if-replica-exists -config /app/litestream.yml "$HALEECO_DB_PATH"
  fi
  exec litestream replicate -config /app/litestream.yml -exec "node server/src/index.js"
else
  echo "LITESTREAM_REPLICA_URL not set — running without persistence (data will not survive a restart)."
  exec node server/src/index.js
fi
