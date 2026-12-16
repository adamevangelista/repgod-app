#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [ ! -f .env ]; then
    echo "Missing $APP_DIR/.env. Run deploy/setup.sh first." >&2
    exit 1
fi

compose() {
    docker compose -f deploy/compose.yml --env-file .env "$@"
}

echo "==> Getting the latest code"
git fetch --quiet origin main
git reset --quiet --hard origin/main
echo "    now at $(git log -1 --format='%h %s')"

echo "==> Building and starting RepGod"
compose up -d --build --remove-orphans

echo "==> Waiting for the app to report healthy"
for _ in $(seq 1 40); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$(compose ps -q app)" 2>/dev/null || echo starting)"
    if [ "$status" = "healthy" ]; then
        echo "    healthy"
        docker image prune -f >/dev/null
        echo "==> Done"
        exit 0
    fi
    if [ "$status" = "unhealthy" ]; then
        break
    fi
    sleep 3
done

echo "The app did not become healthy. Recent logs:" >&2
compose logs --tail 60 app >&2
exit 1
