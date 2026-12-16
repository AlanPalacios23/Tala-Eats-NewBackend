#!/usr/bin/env bash
# Read-only RC1 inventory. Run in a separate reviewed checkout, not the live application.
set +x
set -Eeuo pipefail
umask 077
deny(){ printf 'RC1_PREFLIGHT=%s\n' "$1" >&2; exit 2; }
[[ $# == 1 && "$1" =~ ^[a-f0-9]{40}$ ]] || deny EXACT_SHA_REQUIRED
SHA="$1"
ROOT="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"
cd -- "$ROOT"
[[ "$(id -u)" != 0 ]] || deny NON_ROOT_REQUIRED
[[ "$(git rev-parse HEAD)" == "$SHA" ]] || deny WRONG_CHECKOUT
[[ -z "$(git --no-optional-locks status --porcelain --untracked-files=no)" ]] || deny DIRTY_TRACKED_SOURCE
[[ ! -e .env && ! -L .env ]] || deny ROOT_ENV_PRESENT
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || deny NODE_24_REQUIRED
DIR="$HOME/.config/tala-telegram"
CFG="$DIR/pilot.env"
[[ -d "$DIR" && ! -L "$DIR" && "$(stat -c '%u:%a' "$DIR")" == "$(id -u):700" ]] || deny PRIVATE_DIRECTORY_REQUIRED
[[ -f "$CFG" && ! -L "$CFG" && "$(stat -c '%u:%a' "$CFG")" == "$(id -u):600" ]] || deny PRIVATE_CONFIG_REQUIRED
for manifest in package.json modules/{analytics,finance,integration,locations,notifications,payments,restaurants,security,users}/package.json; do
  lock="$(dirname "$manifest")/package-lock.json"
  [[ -f "$lock" && ! -L "$lock" ]] || deny LOCK_REQUIRED
  git ls-files --error-unmatch "$lock" >/dev/null 2>&1 || deny LOCK_NOT_TRACKED
done
# No install, no PM2 invocation, no live endpoint calls, no writes to DB.
env -i HOME="$HOME" PATH="$PATH" node --input-type=module -e 'import {createRequire} from "node:module"; import {resolve} from "node:path"; createRequire(resolve("modules/integration/package.json"))("pg")' >/dev/null 2>&1 || deny LOCAL_DEPENDENCIES_REQUIRED
printf 'RC1_SOURCE=%s\nRC1_LOCKS=10_PRESENT_TRACKED\n' "$SHA"
env -i HOME="$HOME" PATH="$PATH" node scripts/telegram-kali-deployment-plan.mjs --manifest "$SHA" || deny MANIFEST_FAILED
rc=0
env -i HOME="$HOME" PATH="$PATH" node --env-file="$CFG" scripts/telegram-kali-deployment-plan.mjs --inspect-menu-digital "$SHA" || rc=$?
[[ "$rc" == 1 ]] || deny INSPECT_UNEXPECTED_EXIT
# The planner deliberately exits 1 because migration/restore/identity evidence is separate.
printf 'RC1_PREFLIGHT=INVENTORY_ONLY_REVIEW_REQUIRED\nCOMMERCIAL_READY=false\n'
exit 1
