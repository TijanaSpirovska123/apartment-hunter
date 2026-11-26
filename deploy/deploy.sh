#!/usr/bin/env bash
# F5.1: update the VPS to the newest main and restart what changed. Run by GitHub Actions over SSH
# (forced command of its deploy key) on every push to main; can also be run by hand on the server.
# Only touches /opt/apartment-hunter and its own containers (project "apartment-hunter").
set -euo pipefail

main() {
  cd /opt/apartment-hunter
  exec 9>/tmp/apartment-hunter-deploy.lock
  flock 9 # one deploy at a time

  echo "[deploy] $(date -Is) fetching main"
  git fetch --quiet origin main
  git reset --hard --quiet origin/main
  echo "[deploy] at $(git log --oneline -1)"

  # Builds first; when the build fails nothing is replaced and the running app keeps going.
  docker compose -f docker-compose.prod.yml build
  docker compose -f docker-compose.prod.yml up -d --remove-orphans
  docker image prune -f >/dev/null

  for _ in $(seq 1 30); do
    if [ "$(docker inspect -f '{{.State.Health.Status}}' ah_api 2>/dev/null)" = healthy ]; then
      echo "[deploy] done: api healthy"
      docker compose -f docker-compose.prod.yml ps --format 'table {{.Name}}\t{{.Status}}'
      return 0
    fi
    sleep 5
  done
  echo "[deploy] api did not become healthy; last log lines:" >&2
  docker compose -f docker-compose.prod.yml logs --tail 40 migrate api >&2
  return 1
}

# Wrapped in main so bash has read the whole file before `git reset` may change it.
main "$@"
exit $?
