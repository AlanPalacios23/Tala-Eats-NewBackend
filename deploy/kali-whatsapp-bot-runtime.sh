#!/usr/bin/env bash
# PM2 supervised canonical runtime, isolated disposable PG18.
set +x
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
PG=/usr/lib/postgresql/18/bin
PORT=18433
LAB=""
CHILD=""
STARTED=0
fail(){ echo "WHATSAPP_BOT_RUNTIME_DENIED=$*" >&2; exit 1; }
[[ "$#" == 1 ]] || fail CONFIG_PATH
case "${TALA_WHATSAPP_SMOKE_APPROVAL:-}" in
 I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE) [[ "$1" == "$HOME/.config/tala-whatsapp-smoke/smoke.env" ]] || fail CONFIG_PATH; MODE=test-number ;;
 I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE) [[ "$1" == "$HOME/.config/tala-whatsapp-smoke/official.env" ]] || fail CONFIG_PATH; MODE=official-private-pilot ;;
 *) fail APPROVAL ;;
esac
[[ -f "$1" && ! -L "$1" && "$(stat -c '%u:%a' "$1")" == "$(id -u):600" ]] || fail CONFIG_PERMISSIONS
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || fail NODE_24
[[ "$(git -C "$ROOT" branch --show-current)" == release/core-v2-rc5-pm2-single-stage && -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" && ! -e "$ROOT/.env" ]] || fail SOURCE
for v in DATABASE_URL STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET STRIPE_LIVE_SECRET_KEY PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSSLMODE; do
 [[ -z "${!v:-}" ]] || fail "UNSET_$v"
done
[[ -x "$PG/initdb" && -x "$PG/pg_ctl" && -x "$PG/psql" && -x "$PG/postgres" ]] || fail PG18_REQUIRED
[[ "$("$PG/postgres" --version)" == *"PostgreSQL) 18."* ]] || fail PG18_REQUIRED
[[ -z "$(ss -H -ltn "sport = :$PORT")" ]] || fail PG_PORT_BUSY
[[ -x "$ROOT/modules/integration/node_modules/.bin/tsx" ]] || fail RUN_INSTALL_FIRST
cleanup(){
 local status=$?
 trap - EXIT INT TERM
 if [[ -n "$CHILD" ]]; then
  kill -TERM "$CHILD" 2>/dev/null || true
  wait "$CHILD" 2>/dev/null || true
 fi
 if [[ "$STARTED" == 1 ]]; then
  if ! "$PG/pg_ctl" -D "$LAB/data" -m fast -w stop >/dev/null 2>&1; then
   echo 'BOT_TEMP_CLUSTER_STOP_FAILED_PRESERVED' >&2
   exit 1
  fi
 fi
 if [[ -n "$LAB" && "$LAB" == "$HOME/.cache/tala-whatsapp-pilot."* && ! -L "$LAB" && -f "$LAB/TALA_WHATSAPP_PILOT_ONLY" ]]; then
  rm -rf -- "$LAB"
  echo 'BOT_TEMP_CLUSTER_CLEANED=TRUE'
 fi
 exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$HOME/.cache"
LAB="$(mktemp -d "$HOME/.cache/tala-whatsapp-pilot.XXXXXXXX")"
touch "$LAB/TALA_WHATSAPP_PILOT_ONLY"
mkdir -m 700 "$LAB/run"
pass="$(openssl rand -hex 24)"
printf '%s\n' "$pass" > "$LAB/password"
"$PG/initdb" -D "$LAB/data" --username=whatsapp_pilot --pwfile="$LAB/password" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --no-instructions >/dev/null
"$PG/pg_ctl" -D "$LAB/data" -l "$LAB/postgres.log" -o "-c listen_addresses=127.0.0.1 -p $PORT -c unix_socket_directories=$LAB/run -c max_connections=30" -w start >/dev/null
STARTED=1
export PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=whatsapp_pilot PGPASSWORD="$pass"
"$PG/psql" -X -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE tala_core_v2_test"
"$PG/psql" -X -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE tala_restaurants_v2_test"
for sql in "$ROOT/modules/whatsapp/migrations/"*.sql; do
 "$PG/psql" -X -q -v ON_ERROR_STOP=1 -d tala_core_v2_test -f "$sql"
done
for sql in "$ROOT/modules/restaurants/migrations/"*.sql; do
 "$PG/psql" -X -q -v ON_ERROR_STOP=1 -d tala_restaurants_v2_test -f "$sql"
done
cat "$1" > "$LAB/runtime.env"
printf '%s\n' "TALA_WHATSAPP_CORE_DB=postgresql://whatsapp_pilot:$pass@127.0.0.1:$PORT/tala_core_v2_test" "TALA_WHATSAPP_RESTAURANTS_DB=postgresql://whatsapp_pilot:$pass@127.0.0.1:$PORT/tala_restaurants_v2_test" "TALA_WHATSAPP_INBOX_KEY=$(openssl rand -hex 32)" >> "$LAB/runtime.env"
unset pass PGHOST PGPORT PGUSER PGPASSWORD
export NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false TALA_WHATSAPP_BOT_MODE="$MODE"
cd "$ROOT"
"$ROOT/modules/integration/node_modules/.bin/tsx" --env-file="$LAB/runtime.env" "$ROOT/scripts/whatsapp-bot-runtime.ts" &
CHILD=$!
wait "$CHILD"
CHILD=""
