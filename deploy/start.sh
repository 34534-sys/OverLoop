#!/bin/bash
# Runs the three Over-Loop processes in one container. If any of them exits, the
# container exits too, so the host (Render) restarts everything cleanly.
set -uo pipefail # no -e: we want to log which process stopped

# Shared secret between API and vision; generated per boot when not provided.
export VISION_TOKEN="${VISION_TOKEN:-$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
WEB_PORT="${PORT:-10000}"

PORT=8090 /app/bin/vision &
PORT=8080 VISION_URL=http://127.0.0.1:8090 /app/bin/api &
cd /app/web && PORT="$WEB_PORT" HOSTNAME=0.0.0.0 node server.js &

trap 'kill 0' TERM INT
status=0
wait -n || status=$?
echo "a process exited (status $status); stopping the container" >&2
kill 0 2>/dev/null || true
exit "$status"
