#!/usr/bin/env bash
# Build the one-container Over-Loop image for Render (linux/amd64) and push it to a registry.
# Used while Render cannot clone the GitHub repo. Run it yourself in your own terminal:
#
#   export IMAGE=docker.io/<your-dockerhub-user>/over-loop:latest
#   export NEXT_PUBLIC_SUPABASE_URL=...        # same values as on Render (Environment tab)
#   export NEXT_PUBLIC_SUPABASE_ANON_KEY=...
#   export NEXT_PUBLIC_SITE_URL=https://e-loop-ot7o.onrender.com
#   docker login                               # once
#   ./scripts/build-image.sh
#
# NEXT_PUBLIC_* are baked into the website at build time, so they must be set here; every other
# variable (DATABASE_URL, API keys, FIRMS_MAP_KEY …) stays on Render and is read at runtime.
set -euo pipefail

cd "$(dirname "$0")/.."

: "${IMAGE:?set IMAGE, e.g. docker.io/<user>/over-loop:latest}"
for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_SITE_URL; do
  if [ -z "${!v:-}" ]; then echo "missing $v (copy it from Render → e-loop → Environment)" >&2; exit 1; fi
done
command -v docker >/dev/null || { echo "docker not found: install Docker Desktop first" >&2; exit 1; }
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "warning: uncommitted changes will be in the image" >&2
fi

rev=$(git rev-parse --short HEAD)
echo "building $IMAGE (commit $rev) for linux/amd64 …"
docker buildx build \
  --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_AUTH_MODE=supabase \
  --build-arg NEXT_PUBLIC_SUPABASE_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY \
  --build-arg NEXT_PUBLIC_SITE_URL \
  --label org.opencontainers.image.revision="$rev" \
  -t "$IMAGE" -t "${IMAGE%:*}:$rev" \
  --push .

echo "pushed $IMAGE and ${IMAGE%:*}:$rev"
echo "Render: Manual Deploy → Deploy latest reference (or set the image URL on first setup)."
