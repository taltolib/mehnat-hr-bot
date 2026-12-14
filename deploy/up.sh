#!/usr/bin/env bash
# Builds and (re)starts the app with every overlay that is set up on this server:
#   sudo bash deploy/up.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ENVF=.env.production
files=(-f docker-compose.yml -f deploy/docker-compose.cloudflare.yml)
if docker network inspect mehnat-davomat >/dev/null 2>&1; then files+=(-f deploy/docker-compose.davomat.yml); fi
if grep -q '^HRBOT_TOKEN=.' "$ENVF"; then files+=(-f deploy/docker-compose.hrbot.yml); fi
echo "Overlay'lar: ${files[*]}"
docker compose --env-file "$ENVF" "${files[@]}" exec -T backup bash /backup.sh --db-only | tail -1
docker compose --env-file "$ENVF" "${files[@]}" up -d --build --no-deps app
