#!/usr/bin/env bash
# Administrative operations only; never stops the bot or starts commerce.
set +x
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
CFG="$HOME/.config/tala-whatsapp-smoke/smoke.env"
[[ -f "$CFG" && ! -L "$CFG" && "$(stat -c '%u:%a' "$CFG")" == "$(id -u):600" ]] || { echo PRIVATE_CONFIG_REQUIRED >&2; exit 1; }
case "$1" in
 --check)
  node --test "$ROOT/tests/whatsapp-meta-admin.test.mjs" "$ROOT/tests/whatsapp-official-preflight.test.mjs"
  ;;
 --official-plan)
  [[ -t 0 ]] || { echo PRIVATE_TERMINAL_REQUIRED >&2; exit 1; }
  read -r -p 'Número oficial mexicano (10 dígitos): ' number
  [[ "$number" =~ ^[0-9]{10}$ ]] || { echo INVALID_MX_NUMBER >&2; exit 1; }
  read -r -p 'WABA ID oficial (vacío para descubrir en el portafolio): ' waba
  [[ -z "$waba" || "$waba" =~ ^[0-9]{8,20}$ ]] || exit 1
  TALA_META_BUSINESS_ID=141648365687966 TALA_META_APP_ID=1908222887127158 TALA_OFFICIAL_DISPLAY_PHONE="52$number" TALA_OFFICIAL_WABA_ID="$waba" node --env-file="$CFG" "$ROOT/scripts/whatsapp-official-preflight.mjs"
  ;;
 --test-draft-plan)
  node --env-file="$CFG" "$ROOT/scripts/meta-admin.mjs" plan
  ;;
 --test-draft-apply)
  [[ "${2:-}" =~ ^[a-f0-9]{64}$ ]] || { echo PLAN_HASH_REQUIRED >&2; exit 1; }
  node --env-file="$CFG" "$ROOT/scripts/meta-admin.mjs" apply-drafts "$2"
  ;;
 *) echo 'Usage: --check | --official-plan | --test-draft-plan | --test-draft-apply PLAN_HASH'; exit 1;;
esac
