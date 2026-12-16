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
report="$(env -i HOME="$HOME" PATH="$PATH" node --env-file="$CFG" scripts/telegram-kali-deployment-plan.mjs --inspect-menu-digital "$SHA" 2>/dev/null)" || rc=$?
[[ "$rc" == 1 ]] || deny INSPECT_UNEXPECTED_EXIT
# Exit 1 alone is not proof that a planner completed; require its exact report contract.
state="$(printf '%s' "$report" | env -i HOME="$HOME" PATH="$PATH" node --input-type=module -e '
import fs from "node:fs";
const r=JSON.parse(fs.readFileSync(0,"utf8"));
if(r.source!==process.argv[1]||r.commercialReady!==false||r.executed!==false)process.exit(2);
if(r.status==="TARGET_DENIED"){console.log("TARGET_DENIED");process.exit(0);}
if(r.profile!=="food-menu-private-test") {console.log("WRONG_PROFILE");process.exit(0);}
const expected=["core","restaurants","users","payments","finance","locations","notifications","security","analytics","integration"].map(x=>"tala_"+x+"_v2_test");
if(!Array.isArray(r.databases)||r.databases.length!==10||new Set(r.databases.map(d=>d.db)).size!==10||!expected.every(x=>r.databases.some(d=>d.db===x)))process.exit(2);
if(!["BLOCKED","INVENTORY_PRESENT_HISTORY_UNVERIFIED"].includes(r.status))process.exit(2);
console.log(r.status);
' "$SHA" 2>/dev/null)" || deny INVALID_INSPECT_REPORT
case "$state" in
 TARGET_DENIED|WRONG_PROFILE) deny "$state";;
 BLOCKED|INVENTORY_PRESENT_HISTORY_UNVERIFIED) ;;
 *) deny INVALID_INSPECT_STATUS;;
esac
printf '%s\n' "$report"
printf 'RC1_PREFLIGHT=INVENTORY_ONLY_REVIEW_REQUIRED\nRC1_PLANNER_STATUS=%s\nCOMMERCIAL_READY=false\n' "$state"
exit 1
