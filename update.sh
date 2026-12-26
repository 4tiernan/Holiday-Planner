#!/usr/bin/env bash
# Backs up the database, pulls the newest published version, and restarts.
set -euo pipefail

main() {
  cd "$(dirname "$0")"
  if [ -n "$(docker compose ps -q --status running app)" ]; then
    echo "Backing up..."
    docker compose exec -T app node dist/cli.js backup
    echo "Current version: $(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$(docker compose ps -q app)")"
  else
    echo "App is not running, so no backup was made."
  fi
  git pull --ff-only
  docker compose pull
  if docker compose up -d --wait --wait-timeout 90; then
    echo "Updated and healthy."
  else
    docker compose logs --tail 40 app
    echo "The new version did not start. To go back to the version before, see https://4tiernan.github.io/Holiday-Planner/update-and-back-up" >&2
    exit 1
  fi
}
main "$@"; exit
