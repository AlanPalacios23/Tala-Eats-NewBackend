#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
DIR="$HOME/.config/tala-telegram"
CFG="$DIR/pilot.env"
PM2DIR="$HOME/.pm2-tala-telegram"
APP=tala-eats-telegram
TSX="$ROOT/modules/integration/node_modules/.bin/tsx"
APPROVAL=I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE
cd "$ROOT"
fail(){ echo "TELEGRAM_DEPLOY_DENIED=$*" >&2; exit 1; }
check_source(){
 [[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || fail NODE_24_REQUIRED
 [[ -z "$(git status --porcelain --untracked-files=no)" && ! -e .env ]] || fail DIRTY_SOURCE
}
check_runner(){
 [[ -x "$TSX" ]] || fail "TSX_REQUIRED: npm --prefix modules/integration install --include=dev --ignore-scripts --no-audit --no-fund"
}
private_config(){
 [[ -d "$DIR" && ! -L "$DIR" && "$(stat -c '%u:%a' "$DIR")" == "$(id -u):700" && -f "$CFG" && ! -L "$CFG" && "$(stat -c '%u:%a' "$CFG")" == "$(id -u):600" ]] || fail PRIVATE_CONFIG_REQUIRED
}
case "${1:---help}" in
 --configure)
  check_source
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  mkdir -p -m 700 "$DIR"
  [[ ! -L "$DIR" && "$(stat -c '%u:%a' "$DIR")" == "$(id -u):700" && ! -e "$CFG" && ! -L "$CFG" ]] || fail CONFIG_EXISTS_OR_UNSAFE
  read -rs -p 'Token del bot de TALA EATS (BotFather): ' token; echo
  read -r -p 'ID numérico de Telegram del usuario de prueba: ' tester
  [[ "$token" =~ ^[0-9]{5,16}:[A-Za-z0-9_-]{20,100}$ && "$tester" =~ ^[1-9][0-9]{0,15}$ ]] || fail INVALID_CONFIG
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  printf '%s\n' "TELEGRAM_BOT_TOKEN=$token" "TELEGRAM_TESTER_IDS=$tester" "TALA_TELEGRAM_APPROVAL=$APPROVAL" > "$tmp"
  ln -- "$tmp" "$CFG" || fail CONFIG_EXISTS
  unset token
  echo TELEGRAM_CONFIG=READY
  ;;
 --configure-groq)
  check_source; private_config
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  [[ "${2:-}" == I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY ]] || fail SYNTHETIC_APPROVAL_REQUIRED
  if grep -Eq '^(TELEGRAM_GROQ_API_KEY|TALA_TELEGRAM_GROQ_APPROVAL)=' "$CFG"; then fail GROQ_ALREADY_CONFIGURED; fi
  read -rs -p 'Clave Groq dedicada al piloto (oculta): ' key; echo
  [[ "$key" =~ ^gsk_[A-Za-z0-9_-]{16,200}$ ]] || fail GROQ_KEY_INVALID
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_GROQ_API_KEY=$key" "TALA_TELEGRAM_GROQ_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY" >> "$tmp"
  mv -T -- "$tmp" "$CFG"
  unset key
  echo TELEGRAM_GROQ_CONFIG=READY
  ;;
 --configure-miniapp)
  check_source; private_config
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  if grep -Eq '^TELEGRAM_MINIAPP_(URL|PORT)=' "$CFG"; then fail MINIAPP_ALREADY_CONFIGURED; fi
  read -r -p 'URL HTTPS de la Mini App (termina en /telegram/): ' url
  [[ "$url" =~ ^https://[a-zA-Z0-9.-]+/telegram/$ ]] || fail MINIAPP_URL_INVALID
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_MINIAPP_URL=$url" "TELEGRAM_MINIAPP_PORT=18288" >> "$tmp"
  mv -T -- "$tmp" "$CFG"
  echo TELEGRAM_MINIAPP_CONFIG=READY
  ;;
 --configure-catalog)
  check_source; private_config
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  [[ "${2:-}" == I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY ]] || fail CATALOG_APPROVAL_REQUIRED
  if grep -Eq '^(TELEGRAM_CATALOG_DB_URL|TALA_TELEGRAM_CATALOG_APPROVAL)=' "$CFG"; then fail CATALOG_ALREADY_CONFIGURED; fi
  read -rs -p 'URL de PostgreSQL de prueba M6 (oculta): ' db; echo
  [[ "$db" =~ ^postgresql://[^[:space:]#?]+@127\.0\.0\.1:[0-9]+/tala_restaurants_v2_test$ ]] || fail CATALOG_DB_INVALID
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_CATALOG_DB_URL=$db" "TALA_TELEGRAM_CATALOG_APPROVAL=I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY" >> "$tmp"
  mv -T -- "$tmp" "$CFG"
  unset db
  echo TELEGRAM_CATALOG_CONFIG=READY
  ;;
 --configure-quote)
  check_source; private_config
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  [[ "${2:-}" == I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY ]] || fail QUOTE_APPROVAL_REQUIRED
  grep -q '^TELEGRAM_CATALOG_DB_URL=' "$CFG" || fail CATALOG_CONFIG_REQUIRED
  if grep -Eq '^(TELEGRAM_(ORDERS|INTEGRATION)_QUOTE_DB_URL|TALA_TELEGRAM_QUOTE_APPROVAL)=' "$CFG"; then fail QUOTE_ALREADY_CONFIGURED; fi
  read -rs -p 'URL PostgreSQL M1 de prueba (oculta): ' orders; echo
  read -rs -p 'URL PostgreSQL M11 de prueba (oculta): ' integration; echo
  [[ "$orders" =~ ^postgresql://[^[:space:]#?]+@127\.0\.0\.1:[0-9]+/tala_core_v2_test$ ]] || fail QUOTE_DB_INVALID
  [[ "$integration" =~ ^postgresql://[^[:space:]#?]+@127\.0\.0\.1:[0-9]+/tala_integration_v2_test$ ]] || fail QUOTE_DB_INVALID
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_ORDERS_QUOTE_DB_URL=$orders" "TELEGRAM_INTEGRATION_QUOTE_DB_URL=$integration" "TALA_TELEGRAM_QUOTE_APPROVAL=I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY" >> "$tmp"
  mv -T -- "$tmp" "$CFG"
  unset orders integration
  echo TELEGRAM_QUOTE_CONFIG=READY
  ;;
 --configure-state)
  check_source; private_config
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  [[ "${2:-}" == I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY ]] || fail STATE_APPROVAL_REQUIRED
  if grep -Eq '^(TELEGRAM_STATE_DB_URL|TALA_TELEGRAM_STATE_APPROVAL)=' "$CFG"; then fail STATE_ALREADY_CONFIGURED; fi
  read -rs -p 'URL PostgreSQL M11 de prueba para sesiones (oculta): ' db; echo
  [[ "$db" =~ ^postgresql://[^[:space:]#?]+@127\.0\.0\.1:[0-9]+/tala_integration_v2_test$ ]] || fail STATE_DB_INVALID
  tmp="$(mktemp "$DIR/.pilot.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat "$CFG" > "$tmp"
  printf '\n%s\n' "TELEGRAM_STATE_DB_URL=$db" "TALA_TELEGRAM_STATE_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY" >> "$tmp"
  mv -T -- "$tmp" "$CFG"
  unset db
  echo TELEGRAM_STATE_CONFIG=READY
  ;;
 --check)
  check_source
  check_runner
  "$TSX" --no-experimental-strip-types --test tests/telegram-*.test.mjs
  ;;
 --check-catalog)
  check_source; private_config; check_runner
  NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false \
   "$TSX" --no-experimental-strip-types --env-file="$CFG" "$ROOT/scripts/telegram-catalog-preflight.ts"
  ;;
 --start)
  check_source; private_config
  [[ "${2:-}" == "$APPROVAL" ]] || fail EXPLICIT_APPROVAL_REQUIRED
  bash "$0" --check
  export PM2_HOME="$PM2DIR"
  if pm2 describe "$APP" >/dev/null 2>&1; then fail EXISTING_PROCESS; fi
  if grep -Eq '^TELEGRAM_(CATALOG|STATE)_DB_URL=' "$CFG"; then
    export NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false
  fi
  # Parse the real environment rather than relying on a line prefix in pilot.env.
  local_profile="$(node --env-file="$CFG" --input-type=module -e 'console.log(process.env.TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL||process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL||Object.keys(process.env).some(k=>/^(?:TALA_TELEGRAM_NATIVE_FOOD_|TALA_NATIVE_FOOD_|TALA_NATIVE_DELIVERY_COUPON_|TALA_HOSTED_NATIVE_DELIVERY_)/.test(k)&&Boolean(process.env[k]))?"menu-digital":"legacy")')"
  if [[ "$local_profile" == menu-digital ]]; then
    node --env-file="$CFG" "$ROOT/scripts/telegram-menu-digital-start-gate.mjs" || fail MENU_DIGITAL_GO_EVIDENCE_REQUIRED
  fi
  if [[ "${3:-}" == I_APPROVE_BOUNDED_PRIVATE_PILOT_RESTART ]]; then
    pm2 start "$ROOT/deploy/telegram-pilot.ecosystem.config.cjs" --only "$APP"
  else
    pm2 start "$TSX" --name "$APP" --interpreter none --no-autorestart --kill-timeout 40000 --cwd "$ROOT" -- --no-experimental-strip-types --env-file="$CFG" "$ROOT/scripts/telegram-bot-runtime.mjs"
  fi
  echo TELEGRAM_START_REQUESTED_CHECK_LOGS
  ;;
 --status)
  PM2_HOME="$PM2DIR" pm2 list
  PM2_HOME="$PM2DIR" pm2 logs "$APP" --lines 20 --nostream
  ;;
 --stop)
  PM2_HOME="$PM2DIR" pm2 delete "$APP"
  ;;
 *) echo 'Usage: --configure | --configure-groq I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY | --configure-miniapp | --configure-catalog I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY | --configure-quote I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY | --configure-state I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY | --check | --check-catalog | --start I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE [I_APPROVE_BOUNDED_PRIVATE_PILOT_RESTART] | --status | --stop';;
esac
