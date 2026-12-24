#!/usr/bin/env bash
# Local stack for Linux without Docker (cloud containers, CI runners): PostgreSQL 16 from the OS, the game API on
# Node with the local auth stub, and optionally the web preview of the app. Development only; everything binds to
# 127.0.0.1 and the secrets are random per state directory (.local-dev/, git-ignored).
#
#   scripts/dev-linux.sh up        # database + migrations + synthetic release + API
#   scripts/dev-linux.sh web       # also export and serve the app's web preview (screenshot evidence only)
#   scripts/dev-linux.sh down
#
# The web preview is not a shipping target (ADR 0018); native builds remain the only release path.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$REPO/.local-dev"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA_DIR="${KA_PGDATA:-/var/tmp/kapg/data}"
DB_PORT="${KA_DB_PORT:-54329}"
API_PORT="${KA_API_PORT:-8797}"
WEB_PORT="${KA_WEB_PORT:-8081}"
RT_PORT="${KA_RT_PORT:-8798}"
mkdir -p "$STATE"

secret() { head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '='; }
setting() { # name -> value persisted in $STATE/linux.env
  local name="$1"
  if ! grep -q "^$name=" "$STATE/linux.env" 2>/dev/null; then echo "$name=$(secret)" >>"$STATE/linux.env"; fi
  grep "^$name=" "$STATE/linux.env" | cut -d= -f2-
}

as_postgres() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }

db_up() {
  if [ ! -d "$PGDATA_DIR" ]; then
    mkdir -p "$(dirname "$PGDATA_DIR")"
    [ "$(id -u)" = 0 ] && chown postgres "$(dirname "$PGDATA_DIR")"
    as_postgres "$PGBIN/initdb -D $PGDATA_DIR -U postgres --auth=trust" >/dev/null
  fi
  if ! as_postgres "$PGBIN/pg_ctl -D $PGDATA_DIR status" >/dev/null 2>&1; then
    as_postgres "$PGBIN/pg_ctl -D $PGDATA_DIR -o '-p $DB_PORT -k /tmp' -l $PGDATA_DIR/../log start" >/dev/null
  fi
  for _ in $(seq 30); do pg_isready -h 127.0.0.1 -p "$DB_PORT" >/dev/null 2>&1 && break; sleep 1; done
  psql "postgres://postgres@127.0.0.1:$DB_PORT/postgres" -Atc \
    "SELECT 1 FROM pg_database WHERE datname='knowledge_arena'" | grep -q 1 ||
    psql "postgres://postgres@127.0.0.1:$DB_PORT/postgres" -c "CREATE DATABASE knowledge_arena" >/dev/null
}

seed() {
  local url="postgres://postgres@127.0.0.1:$DB_PORT/knowledge_arena"
  if psql "$url" -Atc "SELECT 1 FROM content.active_release" 2>/dev/null | grep -q 1; then
    # already seeded: still apply any migrations added since
    (cd "$REPO" && MIGRATOR_DATABASE_URL="$url" pnpm --silent db:migrate >/dev/null)
    return
  fi
  # original dev cover art (needs Python with Pillow; without it topics use the drawn fallback cover)
  python3 "$REPO/tools/brand/dev_covers.py" "$STATE/media" >/dev/null 2>&1 || true
  (cd "$REPO" && DATABASE_URL="$url" ENVIRONMENT=development DEV_MEDIA_DIR="$STATE/media" DEV_COSMETIC_DIR="$STATE/cosmetics" pnpm --silent --filter @ka/api seed:dev)
  local pw
  pw="$(setting API_DB_PASSWORD)"
  psql "$url" -v ON_ERROR_STOP=1 -qc "ALTER ROLE ka_api LOGIN PASSWORD '$pw'"
}

accounts() { # three local players (a room of three needs them) with scrypt hashes (same format as scripts/provision-local.mjs)
  node -e '
    const { randomBytes, scryptSync, createHash } = require("node:crypto");
    const seed = process.argv[1];
    const out = [1, 2, 3].map((i) => {
      const email = `player${i}@local.test`;
      const salt = randomBytes(16);
      const id = createHash("sha256").update(seed + email).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, "$1-$2-4$3-8$4-$5");
      return { id, email, salt: salt.toString("hex"), passwordHash: scryptSync(process.argv[2], salt, 64).toString("hex") };
    });
    console.log(JSON.stringify(out));
  ' "$(setting ACCOUNT_SEED)" "$(setting PLAYER_PASSWORD)"
}

api_up() {
  if curl -fsS "http://127.0.0.1:$API_PORT/v1/config" >/dev/null 2>&1; then return; fi
  (
    cd "$REPO/services/api"
    ENVIRONMENT=development POOL_GATE=warn STORE_ENVIRONMENT=SANDBOX PORT="$API_PORT" DEV_BIND_HOST=127.0.0.1 \
      DEV_LOCAL_ACCOUNTS="$(accounts)" \
      DATABASE_URL="postgres://ka_api:$(setting API_DB_PASSWORD)@127.0.0.1:$DB_PORT/knowledge_arena" \
      JWT_ISSUER="http://127.0.0.1:$API_PORT/auth/v1" SUPABASE_JWT_SECRET="$(setting JWT_SECRET)" \
      PUBLISH_SIGNING_SECRET="$(setting PUBLISH_SECRET)" SERVICE_SIGNING_SECRET="$(setting SERVICE_SECRET)" \
      TICKET_SECRET="$(setting TICKET_SECRET)" \
      MEDIA_SIGNING_SECRET="$(setting MEDIA_SECRET)" PUBLIC_API_URL="http://127.0.0.1:$API_PORT" DEV_MEDIA_DIR="$STATE/media" DEV_COSMETIC_DIR="$STATE/cosmetics" \
      REALTIME_PUBLIC_URL="ws://127.0.0.1:$RT_PORT" REALTIME_INTERNAL_URL="http://127.0.0.1:$RT_PORT" \
      DEV_WEB_ORIGIN="http://127.0.0.1:$WEB_PORT" nohup node --import tsx src/node-server.ts >"$STATE/api.log" 2>&1 &
    echo $! >"$STATE/api.pid"
  )
  for _ in $(seq 60); do curl -fsS "http://127.0.0.1:$API_PORT/v1/config" >/dev/null 2>&1 && return; sleep 1; done
  echo "API did not start; see $STATE/api.log" >&2
  exit 1
}

realtime_up() { # rooms and ranked (Durable Objects) through wrangler's local runtime, like scripts/start-dev.ps1
  if curl -fsS "http://127.0.0.1:$RT_PORT/health" >/dev/null 2>&1; then return; fi
  umask 077
  printf 'API_URL=%s\nPUBLIC_WS_URL=%s\nSERVICE_SIGNING_SECRET=%s\nTICKET_SECRET=%s\nWRANGLER_SEND_METRICS=false\n' \
    "http://127.0.0.1:$API_PORT" "ws://127.0.0.1:$RT_PORT" "$(setting SERVICE_SECRET)" "$(setting TICKET_SECRET)" \
    >"$STATE/realtime.env"
  (
    cd "$REPO/services/realtime"
    nohup node node_modules/wrangler/bin/wrangler.js dev --local --config wrangler.local.toml \
      --env-file "$STATE/realtime.env" --ip 127.0.0.1 --port "$RT_PORT" --persist-to "$STATE/durable-objects" \
      >"$STATE/realtime.log" 2>&1 &
    echo $! >"$STATE/realtime.pid"
  )
  for _ in $(seq 90); do curl -fsS "http://127.0.0.1:$RT_PORT/health" >/dev/null 2>&1 && return; sleep 1; done
  echo "realtime did not start; see $STATE/realtime.log" >&2
  exit 1
}

web_up() {
  if curl -fsS "http://127.0.0.1:$WEB_PORT" >/dev/null 2>&1; then return; fi
  (
    cd "$REPO/apps/mobile"
    CI=1 EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1 EXPO_PUBLIC_API_URL="http://127.0.0.1:$API_PORT" \
      EXPO_PUBLIC_SUPABASE_URL="http://127.0.0.1:$API_PORT" EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InF1aXptYW4tbG9jYWwifQ.local \
      EXPO_PUBLIC_LOCAL_LOGIN=1 EXPO_PUBLIC_DEV_COSMETIC_CDN="http://127.0.0.1:$API_PORT/dev-cosmetics" \
      nohup npx expo start --web --clear --localhost --port "$WEB_PORT" >"$STATE/web.log" 2>&1 &
    echo $! >"$STATE/web.pid"
  )
  for _ in $(seq 120); do curl -fsS "http://127.0.0.1:$WEB_PORT" >/dev/null 2>&1 && break; sleep 1; done
  echo "web preview http://127.0.0.1:$WEB_PORT (players player1@local.test / player2@local.test," \
    "password in $STATE/linux.env PLAYER_PASSWORD)"
}

case "${1:-up}" in
  up) db_up && seed && api_up && realtime_up && echo "API http://127.0.0.1:$API_PORT, realtime ws://127.0.0.1:$RT_PORT" ;;
  web) db_up && seed && api_up && realtime_up && web_up ;;
  web-restart) # Metro's file watcher does not see edits in some containers; restart it to pick them up
    [ -f "$STATE/web.pid" ] && pkill -P "$(cat "$STATE/web.pid")" 2>/dev/null || true
    pkill -f "expo start --web" 2>/dev/null || true
    rm -f "$STATE/web.pid"; sleep 1; web_up ;;
  down)
    for p in api realtime web; do
      [ -f "$STATE/$p.pid" ] || continue
      # a process without children makes pkill fail, and that ended the whole script before anything was stopped
      pkill -P "$(cat "$STATE/$p.pid")" 2>/dev/null || true
      kill "$(cat "$STATE/$p.pid")" 2>/dev/null || true
      rm -f "$STATE/$p.pid"
    done
    as_postgres "$PGBIN/pg_ctl -D $PGDATA_DIR stop" >/dev/null 2>&1 || true
    ;;
  *) echo "usage: $0 up|web|down" >&2; exit 2 ;;
esac
