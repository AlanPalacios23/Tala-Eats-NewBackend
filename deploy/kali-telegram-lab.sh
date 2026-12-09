#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
LAB="$HOME/.local/share/tala-telegram-lab"
CFG="$HOME/.config/tala-telegram/pilot.env"
BIN=/usr/lib/postgresql/18/bin
PORT=15465
APPROVAL=I_APPROVE_DISPOSABLE_TELEGRAM_CATALOG_SEED
fail(){ echo "TELEGRAM_LAB_DENIED=$1" >&2; exit 1; }
cd "$ROOT"
[[ "$(id -u)" != 0 && "$HOME" =~ ^/[A-Za-z0-9_./-]+$ ]] || fail LOCAL_USER_REQUIRED
[[ -x "$BIN/initdb" && -x "$BIN/pg_ctl" ]] || fail POSTGRESQL_18_REQUIRED
[[ -z "$(git status --porcelain --untracked-files=no)" && ! -e .env ]] || fail DIRTY_SOURCE
case "${1:-}" in
 --prepare)
  [[ "${2:-}" == "$APPROVAL" ]] || fail EXPLICIT_APPROVAL_REQUIRED
  [[ -f "$CFG" && ! -L "$CFG" && "$(stat -c '%u:%a' "$CFG")" == "$(id -u):600" ]] || fail PRIVATE_BOT_CONFIG_REQUIRED
  [[ ! -L "$(dirname "$CFG")" && "$(stat -c '%u:%a' "$(dirname "$CFG")")" == "$(id -u):700" ]] || fail PRIVATE_CONFIG_DIRECTORY_REQUIRED
  if grep -Eq '^(TELEGRAM_(CATALOG|ORDERS_QUOTE|INTEGRATION_QUOTE|STATE)_DB_URL|TALA_TELEGRAM_(CATALOG|QUOTE|STATE|DEMO_ACCOUNT)_APPROVAL|TELEGRAM_DEMO_(USERS_DB_URL|ACCOUNT_KEY))=' "$CFG"; then fail EXISTING_DB_CONFIG; fi
  grep -Eq '^TELEGRAM_MINIAPP_URL=https://[A-Za-z0-9.-]+/telegram/
  if "$BIN/pg_isready" -h 127.0.0.1 -p "$PORT" >/dev/null 2>&1; then fail PORT_IN_USE; fi
  [[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || fail NODE_24_REQUIRED
  npm install --include=dev --ignore-scripts --no-audit --no-fund
  for module in restaurants users integration; do npm --prefix "modules/$module" install --include=dev --ignore-scripts --no-audit --no-fund; done
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || fail DEPENDENCIES_CHANGED_TRACKED_SOURCE
  mkdir -p "$(dirname "$LAB")"
  mkdir -m 700 "$LAB"
  mkdir -m 700 "$LAB/socket"
  started=false
  trap 'if [[ "$started" == true ]]; then "$BIN/pg_ctl" -D "$LAB/data" -m fast -w stop >/dev/null 2>&1 || true; fi; echo TELEGRAM_LAB_PREPARE_FAILED_NO_BOT_RESTART >&2' ERR
  password="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  printf '%s\n' "$password" > "$LAB/init.pw"
  "$BIN/initdb" -D "$LAB/data" --username=tala_telegram_lab --pwfile="$LAB/init.pw" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --locale=C.UTF-8 >/dev/null
  rm "$LAB/init.pw"
  printf "\nlisten_addresses = '127.0.0.1'\nport = %s\nunix_socket_directories = '%s/socket'\n" "$PORT" "$LAB" >> "$LAB/data/postgresql.conf"
  "$BIN/pg_ctl" -D "$LAB/data" -l "$LAB/postgres.log" -w start
  started=true
  export PGPASSWORD="$password" PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=tala_telegram_lab PGDATABASE=postgres
  for db in tala_core_v2_test tala_restaurants_v2_test tala_users_v2_test tala_integration_v2_test; do "$BIN/createdb" "$db"; done
  for file in migrations/*.sql; do "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_core_v2_test -f "$file" >/dev/null; done
  "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_core_v2_test -f modules/integration/m1-extension/011_telegram_demo_customer_projection.sql >/dev/null
  for module in restaurants users integration; do
   db="tala_${module}_v2_test"
   for file in "modules/$module/migrations/"*.sql; do "$BIN/psql" -X -v ON_ERROR_STOP=1 -d "$db" -f "$file" >/dev/null; done
  done
  "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_restaurants_v2_test -f modules/integration/m6-extension/008_order_stock_holds.sql >/dev/null
  base="postgresql://tala_telegram_lab:$password@127.0.0.1:$PORT"
  export TELEGRAM_CATALOG_DB_URL="$base/tala_restaurants_v2_test"
  export TELEGRAM_ORDERS_QUOTE_DB_URL="$base/tala_core_v2_test"
  export TELEGRAM_INTEGRATION_QUOTE_DB_URL="$base/tala_integration_v2_test"
  export TELEGRAM_SEED_USERS_DB_URL="$base/tala_users_v2_test"
  export TALA_TELEGRAM_CATALOG_APPROVAL=I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY
  export TALA_TELEGRAM_QUOTE_APPROVAL=I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY
  export TALA_TELEGRAM_SEED_APPROVAL="$APPROVAL"
  export NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false
  modules/integration/node_modules/.bin/tsx --no-experimental-strip-types modules/integration/scripts/telegram-demo-catalog-bootstrap.ts
  # Only publish connection configuration after all quotes and chat acceptance pass.
  tmp="$(mktemp "$(dirname "$CFG")/.pilot.XXXXXXXX")"
  cp "$CFG" "$LAB/pilot.before.env"
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_CATALOG_DB_URL=$TELEGRAM_CATALOG_DB_URL" "TELEGRAM_ORDERS_QUOTE_DB_URL=$TELEGRAM_ORDERS_QUOTE_DB_URL" "TELEGRAM_INTEGRATION_QUOTE_DB_URL=$TELEGRAM_INTEGRATION_QUOTE_DB_URL" "TELEGRAM_STATE_DB_URL=$TELEGRAM_INTEGRATION_QUOTE_DB_URL" "TALA_TELEGRAM_CATALOG_APPROVAL=$TALA_TELEGRAM_CATALOG_APPROVAL" "TALA_TELEGRAM_QUOTE_APPROVAL=$TALA_TELEGRAM_QUOTE_APPROVAL" "TALA_TELEGRAM_STATE_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY" >> "$tmp"
  account_key="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  printf '%s\n' "TELEGRAM_DEMO_USERS_DB_URL=$TELEGRAM_SEED_USERS_DB_URL" "TELEGRAM_DEMO_ACCOUNT_KEY=$account_key" 'TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY' 'TALA_TELEGRAM_IDENTITY_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB' 'TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL=I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY' 'TALA_TELEGRAM_REGISTRATION_APPROVAL=I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY' 'TALA_TELEGRAM_PROVISION_APPROVAL=I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY' >> "$tmp"
  unset account_key
  mv -T -- "$tmp" "$CFG"
  unset password base PGPASSWORD
  trap - ERR
  echo TELEGRAM_LAB_CONFIG_READY_BOT_RESTART_REQUIRED
  echo TELEGRAM_LAB_STATE_NEW_CONSENT_REQUIRED
  ;;
 --start-db)
  [[ -d "$LAB/data" && ! -L "$LAB" && "$(stat -c '%u:%a' "$LAB")" == "$(id -u):700" ]] || fail LAB_NOT_FOUND
  if "$BIN/pg_ctl" -D "$LAB/data" status >/dev/null; then echo TELEGRAM_LAB_DB_ALREADY_RUNNING; else "$BIN/pg_ctl" -D "$LAB/data" -l "$LAB/postgres.log" -w start; fi
  ;;
 *) echo "Usage: --prepare $APPROVAL | --start-db";;
esac
 "$CFG" || fail MINIAPP_CONFIG_REQUIRED
  [[ ! -e "$LAB" && ! -L "$LAB" ]] || fail LAB_ALREADY_EXISTS
  if "$BIN/pg_isready" -h 127.0.0.1 -p "$PORT" >/dev/null 2>&1; then fail PORT_IN_USE; fi
  [[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || fail NODE_24_REQUIRED
  npm install --include=dev --ignore-scripts --no-audit --no-fund
  for module in restaurants users integration; do npm --prefix "modules/$module" install --include=dev --ignore-scripts --no-audit --no-fund; done
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || fail DEPENDENCIES_CHANGED_TRACKED_SOURCE
  mkdir -p "$(dirname "$LAB")"
  mkdir -m 700 "$LAB"
  mkdir -m 700 "$LAB/socket"
  started=false
  trap 'if [[ "$started" == true ]]; then "$BIN/pg_ctl" -D "$LAB/data" -m fast -w stop >/dev/null 2>&1 || true; fi; echo TELEGRAM_LAB_PREPARE_FAILED_NO_BOT_RESTART >&2' ERR
  password="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  printf '%s\n' "$password" > "$LAB/init.pw"
  "$BIN/initdb" -D "$LAB/data" --username=tala_telegram_lab --pwfile="$LAB/init.pw" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --locale=C.UTF-8 >/dev/null
  rm "$LAB/init.pw"
  printf "\nlisten_addresses = '127.0.0.1'\nport = %s\nunix_socket_directories = '%s/socket'\n" "$PORT" "$LAB" >> "$LAB/data/postgresql.conf"
  "$BIN/pg_ctl" -D "$LAB/data" -l "$LAB/postgres.log" -w start
  started=true
  export PGPASSWORD="$password" PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=tala_telegram_lab PGDATABASE=postgres
  for db in tala_core_v2_test tala_restaurants_v2_test tala_users_v2_test tala_integration_v2_test; do "$BIN/createdb" "$db"; done
  for file in migrations/*.sql; do "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_core_v2_test -f "$file" >/dev/null; done
  "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_core_v2_test -f modules/integration/m1-extension/011_telegram_demo_customer_projection.sql >/dev/null
  for module in restaurants users integration; do
   db="tala_${module}_v2_test"
   for file in "modules/$module/migrations/"*.sql; do "$BIN/psql" -X -v ON_ERROR_STOP=1 -d "$db" -f "$file" >/dev/null; done
  done
  "$BIN/psql" -X -v ON_ERROR_STOP=1 -d tala_restaurants_v2_test -f modules/integration/m6-extension/008_order_stock_holds.sql >/dev/null
  base="postgresql://tala_telegram_lab:$password@127.0.0.1:$PORT"
  export TELEGRAM_CATALOG_DB_URL="$base/tala_restaurants_v2_test"
  export TELEGRAM_ORDERS_QUOTE_DB_URL="$base/tala_core_v2_test"
  export TELEGRAM_INTEGRATION_QUOTE_DB_URL="$base/tala_integration_v2_test"
  export TELEGRAM_SEED_USERS_DB_URL="$base/tala_users_v2_test"
  export TALA_TELEGRAM_CATALOG_APPROVAL=I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY
  export TALA_TELEGRAM_QUOTE_APPROVAL=I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY
  export TALA_TELEGRAM_SEED_APPROVAL="$APPROVAL"
  export NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false
  modules/integration/node_modules/.bin/tsx --no-experimental-strip-types modules/integration/scripts/telegram-demo-catalog-bootstrap.ts
  # Only publish connection configuration after all quotes and chat acceptance pass.
  tmp="$(mktemp "$(dirname "$CFG")/.pilot.XXXXXXXX")"
  cp "$CFG" "$LAB/pilot.before.env"
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_CATALOG_DB_URL=$TELEGRAM_CATALOG_DB_URL" "TELEGRAM_ORDERS_QUOTE_DB_URL=$TELEGRAM_ORDERS_QUOTE_DB_URL" "TELEGRAM_INTEGRATION_QUOTE_DB_URL=$TELEGRAM_INTEGRATION_QUOTE_DB_URL" "TELEGRAM_STATE_DB_URL=$TELEGRAM_INTEGRATION_QUOTE_DB_URL" "TALA_TELEGRAM_CATALOG_APPROVAL=$TALA_TELEGRAM_CATALOG_APPROVAL" "TALA_TELEGRAM_QUOTE_APPROVAL=$TALA_TELEGRAM_QUOTE_APPROVAL" "TALA_TELEGRAM_STATE_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY" >> "$tmp"
  account_key="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  printf '%s\n' "TELEGRAM_DEMO_USERS_DB_URL=$TELEGRAM_SEED_USERS_DB_URL" "TELEGRAM_DEMO_ACCOUNT_KEY=$account_key" 'TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_MINIAPP_ACCOUNT_ONLY' 'TALA_TELEGRAM_IDENTITY_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB' 'TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL=I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY' 'TALA_TELEGRAM_REGISTRATION_APPROVAL=I_APPROVE_SYNTHETIC_M4_ENROLLMENT_ONLY' 'TALA_TELEGRAM_PROVISION_APPROVAL=I_APPROVE_SYNTHETIC_NEW_CUSTOMER_PROJECTION_ONLY' >> "$tmp"
  unset account_key
  mv -T -- "$tmp" "$CFG"
  unset password base PGPASSWORD
  trap - ERR
  echo TELEGRAM_LAB_CONFIG_READY_BOT_RESTART_REQUIRED
  ;;
 --start-db)
  [[ -d "$LAB/data" && ! -L "$LAB" && "$(stat -c '%u:%a' "$LAB")" == "$(id -u):700" ]] || fail LAB_NOT_FOUND
  if "$BIN/pg_ctl" -D "$LAB/data" status >/dev/null; then echo TELEGRAM_LAB_DB_ALREADY_RUNNING; else "$BIN/pg_ctl" -D "$LAB/data" -l "$LAB/postgres.log" -w start; fi
  ;;
 *) echo "Usage: --prepare $APPROVAL | --start-db";;
esac
