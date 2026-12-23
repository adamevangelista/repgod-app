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

requested="${1:-${SSH_ORIGINAL_COMMAND:-}}"
requested="${requested##* }"

echo "==> Getting the latest code"
git fetch --quiet origin main
if [[ "$requested" =~ ^[0-9a-f]{40}$ ]]; then
    if ! git merge-base --is-ancestor "$requested" origin/main 2>/dev/null; then
        echo "Commit $requested is not on main. Not deploying." >&2
        exit 1
    fi
    target="$requested"
else
    target="origin/main"
fi
git reset --quiet --hard "$target"
echo "    now at $(git log -1 --format='%h %s')"

echo "==> Building and starting RepGod"
compose up -d --build --remove-orphans

echo "==> Waiting for the app to start"
healthy=false
for _ in $(seq 1 40); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$(compose ps -q app)" 2>/dev/null || echo starting)"
    if [ "$status" = "healthy" ]; then
        healthy=true
        break
    fi
    if [ "$status" = "unhealthy" ]; then
        break
    fi
    sleep 3
done

if [ "$healthy" = true ]; then
    echo "==> Checking the database connection"
    if compose exec -T app python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=20)" >/dev/null 2>&1; then
        docker image prune -f >/dev/null
        echo "==> Done"
        exit 0
    fi
    echo "The app is running but can't reach the database. Check DATABASE_URL in $APP_DIR/.env." >&2
else
    echo "The app did not start." >&2
fi
echo "Recent logs:" >&2
compose logs --tail 60 app >&2
exit 1
