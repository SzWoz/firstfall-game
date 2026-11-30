#!/bin/sh
# Installs dependencies inside the container (Linux binaries) only when the lockfile changed,
# then runs the given command. node_modules is a Docker volume, never the host's macOS copy.
set -e
cd /app
STAMP=node_modules/.lockfile-hash
HASH=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ ! -f "$STAMP" ] || [ "$(cat "$STAMP")" != "$HASH" ]; then
  echo "[entrypoint] installing dependencies (lockfile changed)"
  npm ci --no-audit --no-fund
  echo "$HASH" > "$STAMP"
fi
exec "$@"
