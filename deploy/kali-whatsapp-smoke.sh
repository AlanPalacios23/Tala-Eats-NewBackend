#!/usr/bin/env bash
# One checkout, test number only. No commercial runtime, DB, or tunnel mutations.
set +x
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
BRANCH=release/core-v2-rc5-pm2-single-stage
APP=tala-eats-whatsapp
PORT=18287
PM2DIR="$HOME/.pm2-tala-whatsapp-smoke"
DIR="$HOME/.config/tala-whatsapp-smoke"
ENVFILE="$DIR/smoke.env"
APPROVAL=I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE
TSX="$ROOT/modules/integration/node_modules/.bin/tsx"
case "${1:-}" in
 --official-check|--official-start)
  ENVFILE="$DIR/official.env"
  APPROVAL=I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE
  ;;
esac
fail(){ echo "WHATSAPP_SMOKE_DENIED=$*" >&2; exit 1; }
require(){ command -v "$1" >/dev/null || fail "MISSING_$1"; }
source_guard(){
 require git; require node
 [[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || fail NODE_24_REQUIRED
 [[ "$(git -C "$ROOT" branch --show-current)" == "$BRANCH" ]] || fail WRONG_BRANCH
 case "$(git -C "$ROOT" remote get-url origin)" in
 https://github.com/AlanPalacios23/Tala-Eats-NewBackend.git|https://github.com/AlanPalacios23/Tala-Eats-NewBackend|git@github.com:AlanPalacios23/Tala-Eats-NewBackend.git) ;;
 *) fail WRONG_REPOSITORY ;;
 esac
 [[ ! -e "$ROOT/.env" && -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]] || fail DIRTY_CHECKOUT_OR_ROOT_ENV
 for v in DATABASE_URL STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET STRIPE_LIVE_SECRET_KEY META_ACCESS_TOKEN META_APP_SECRET META_VERIFY_TOKEN META_WABA_ID META_PHONE_NUMBER_ID META_GRAPH_VERSION META_TEST_RECIPIENT META_TEST_DISPLAY_PHONE TALA_OFFICIAL_TEST_PHONE_ID TALA_OFFICIAL_TEST_WABA_ID TALA_META_APP_ID TALA_WHATSAPP_SMOKE_PORT TALA_WHATSAPP_SMOKE_UNTIL TALA_WHATSAPP_SMOKE_APPROVAL NODE_OPTIONS NODE_ENV; do
  [[ -z "${!v:-}" ]] || fail "UNSET_$v"
 done
}
private_dir(){
 mkdir -p -m 700 "$DIR"
 [[ -d "$DIR" && ! -L "$DIR" && "$(stat -c '%u:%a' "$DIR")" == "$(id -u):700" ]] || fail PRIVATE_DIRECTORY_REQUIRED
}
private_env(){
 private_dir
 [[ -f "$ENVFILE" && ! -L "$ENVFILE" && "$(stat -c '%u:%a' "$ENVFILE")" == "$(id -u):600" ]] || fail RUN_CONFIGURE_FIRST
}
configure(){
 source_guard; require openssl; private_dir
 [[ ! -e "$ENVFILE" && ! -L "$ENVFILE" ]] || fail CONFIG_EXISTS_DO_NOT_OVERWRITE
 [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
 local waba pid version display recipient token secret verify tmp
 read -r -p 'Meta WABA ID (test account): ' waba
 read -r -p 'Meta Phone Number ID (test number): ' pid
 read -r -p 'Graph API version (as shown in Meta, e.g. v25.0): ' version
 read -r -p 'Meta test business display phone (digits only, country code): ' display
 read -r -p 'Your registered test recipient (digits only, country code): ' recipient
 read -rs -p 'Meta access token (hidden): ' token; printf '\n'
 read -rs -p 'Meta app secret (hidden, from app settings): ' secret; printf '\n'
 [[ "$waba" =~ ^[0-9]{8,20}$ && "$pid" =~ ^[0-9]{8,20}$ && "$version" =~ ^v[1-9][0-9]?\.[0-9]$ && "$display" =~ ^[1-9][0-9]{7,14}$ && "$recipient" =~ ^[1-9][0-9]{7,14}$ && "$display" != "$recipient" && "$token" =~ ^[A-Za-z0-9_.-]{20,4096}$ && "$secret" =~ ^[a-fA-F0-9]{32,128}$ ]] || fail INVALID_INPUT
 verify="$(openssl rand -hex 32)"
 tmp="$(mktemp "$DIR/.smoke.XXXXXXXX")"
 chmod 600 "$tmp"
 printf '%s\n' "META_WABA_ID=$waba" "META_PHONE_NUMBER_ID=$pid" "META_GRAPH_VERSION=$version" "META_TEST_DISPLAY_PHONE=$display" "META_TEST_RECIPIENT=$recipient" "META_ACCESS_TOKEN=$token" "META_APP_SECRET=$secret" "META_VERIFY_TOKEN=$verify" > "$tmp"
 if ! ln -- "$tmp" "$ENVFILE"; then rm -f -- "$tmp"; fail CONFIG_EXISTS; fi
 rm -f -- "$tmp"
 unset token secret verify
 echo 'WHATSAPP_SMOKE_PRIVATE_CONFIG=READY'
}
ensure_tsx(){
 require npm
 if [[ ! -x "$TSX" ]]; then
  npm --prefix "$ROOT/modules/integration" install --ignore-scripts --no-audit --no-fund --include=dev
 fi
 [[ -x "$TSX" ]] || fail TSX_REQUIRED
 [[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]] || fail INSTALL_CHANGED_TRACKED_FILES
}
fresh_until(){ date -u -d '+4 hours' '+%Y-%m-%dT%H:%M:%SZ'; }
run_private(){
 TALA_WHATSAPP_SMOKE_APPROVAL="$APPROVAL" TALA_WHATSAPP_SMOKE_UNTIL="$(fresh_until)" TALA_WHATSAPP_SMOKE_PORT="$PORT" "$TSX" --env-file="$ENVFILE" "$ROOT/scripts/whatsapp-smoke-preflight.mjs" "$1"
}
check(){
 source_guard; private_env; ensure_tsx
 "$TSX" --test "$ROOT/tests/whatsapp-official-pilot.test.mjs" "$ROOT/tests/whatsapp-bot-navigation.test.mjs" "$ROOT/tests/whatsapp-real-smoke.test.mjs" "$ROOT/tests/whatsapp-smoke-preflight.test.mjs" "$ROOT/tests/whatsapp-meta-transport.test.mjs" "$ROOT/tests/whatsapp-natural-ux.test.mjs" "$ROOT/tests/whatsapp-registration-interest.test.mjs" "$ROOT/tests/whatsapp-ingress-diagnostics.test.mjs" "$ROOT/tests/whatsapp-groq-model.test.mjs" "$ROOT/tests/whatsapp-groq-presenter.test.mjs" "$ROOT/tests/whatsapp-followups.test.mjs" "$ROOT/tests/whatsapp-discovery-preferences.test.mjs" "$ROOT/tests/whatsapp-multi-selection.test.mjs" "$ROOT/tests/whatsapp-guest-tastes.test.mjs" "$ROOT/tests/whatsapp-service-guidance.test.mjs" "$ROOT/tests/whatsapp-advanced-conversation.test.mjs" "$ROOT/tests/whatsapp-compound-turn.test.mjs"
 run_private meta
 echo 'WHATSAPP_SMOKE_CHECK=PASS'
}
start(){
 source_guard; private_env; require pm2; require curl; require ss; require npm; require openssl
 [[ -z "$(ss -H -ltn 'sport = :18433')" ]] || fail PILOT_PG_PORT_BUSY
 [[ "${1:-}" == "$APPROVAL" ]] || fail EXPLICIT_TEST_ONLY_APPROVAL_REQUIRED
 [[ -z "$(ss -H -ltn "sport = :$PORT")" ]] || fail PORT_ALREADY_IN_USE
 check
 export PM2_HOME="$PM2DIR"
 if pm2 describe "$APP" >/dev/null 2>&1 || pm2 describe tala-whatsapp-smoke >/dev/null 2>&1; then fail EXISTING_PROCESS_STOP_FIRST; fi
 for module in "$ROOT" "$ROOT/modules/integration" "$ROOT/modules/restaurants"; do npm --prefix "$module" install --ignore-scripts --no-audit --no-fund; done
 [[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]] || fail INSTALL_CHANGED_TRACKED_FILES
 TALA_WHATSAPP_SMOKE_APPROVAL="$APPROVAL" TALA_WHATSAPP_SMOKE_UNTIL="$(fresh_until)" TALA_WHATSAPP_SMOKE_PORT="$PORT" pm2 start "$(command -v bash)" --name "$APP" --interpreter none --no-autorestart --kill-timeout 30000 --cwd "$ROOT" -- "$ROOT/deploy/kali-whatsapp-bot-runtime.sh" "$ENVFILE"
 local ready=0
 for i in {1..90}; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" | grep -Fq '"service":"tala-eats-whatsapp"'; then ready=1;break;fi
  sleep 1
 done
 if [[ "$ready" != 1 ]] || ! run_private local; then
  pm2 delete "$APP" >/dev/null 2>&1 || true
  fail LOCAL_START_FAILED
 fi
 echo 'WHATSAPP_SMOKE_LOOPBACK=PASS'
 echo "WHATSAPP_SMOKE_PORT=$PORT"
 echo 'WHATSAPP_SMOKE_PUBLIC_ROUTE=MANUAL_NOT_CONFIGURED'
 echo 'WHATSAPP_SMOKE_COMMERCE=DISABLED'
}
case "${1:---help}" in
 --official-configure)
  source_guard; private_env; ensure_tsx
  [[ -t 0 && -t 1 ]] || fail PRIVATE_TERMINAL_REQUIRED
  read -r -p 'Número oficial mexicano de TALA EATS (10 dígitos): ' number
  [[ "$number" =~ ^[0-9]{10}$ ]] || fail INVALID_MX_NUMBER
  read -r -p 'WABA ID oficial (Enter para buscar automáticamente): ' waba
  [[ -z "$waba" || "$waba" =~ ^[0-9]{8,20}$ ]] || fail INVALID_WABA
  TALA_OFFICIAL_DISPLAY_PHONE="52$number" TALA_OFFICIAL_WABA_ID="$waba" "$TSX" --env-file="$ENVFILE" "$ROOT/scripts/whatsapp-official-pilot.mjs" configure
  ;;
 --official-check) check ;;
 --official-start) start "${2:-}" ;;
 --configure) configure ;;
 --check) check ;;
 --meta-check) source_guard; private_env; ensure_tsx; run_private meta ;;
 --start) start "${2:-}" ;;
 --verify-token) source_guard; private_env; ensure_tsx; run_private verify-token ;;
 --status) require curl; curl -fsS --max-time 3 "http://127.0.0.1:$PORT/health"; echo ;;
 --stop) require pm2; [[ -d "$PM2DIR" ]] || fail NO_SMOKE_NAMESPACE; PM2_HOME="$PM2DIR" pm2 delete "$APP" ;;
 *) echo 'Usage: --official-configure | --official-check | --official-start I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE | --configure | --check | --meta-check | --start I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE | --verify-token | --status | --stop' ;;
esac
