#!/usr/bin/env bash
# Read-only source checkout. Generate candidate locks only in disposable directories.
set -euo pipefail
: "${RUNNER_TEMP:?CI disposable runner required}"
out="$RUNNER_TEMP/tala-sec04"
mkdir -p "$out"
work="$(mktemp -d "$RUNNER_TEMP/tala-sec04-work.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT
# npm must not load the same config file as both user and global configuration.
: > "$work/user.npmrc"
: > "$work/global.npmrc"
export NPM_CONFIG_USERCONFIG="$work/user.npmrc"
export NPM_CONFIG_GLOBALCONFIG="$work/global.npmrc"
git ls-files -z -- package.json ':(glob)**/package.json' > "$work/manifests"
printf 'manifest\tlock\tproduction_high_or_critical\tresult\n' > "$out/inventory.tsv"
fail=0
count=0
while IFS= read -r -d '' manifest; do
  count=$((count+1))
  dir="$(dirname "$manifest")"
  dest="$out/$dir"
  pkg="$work/package-$count"
  mkdir -p "$dest" "$pkg"
  # Do not follow symlinks or install workspace, git, local or URL dependencies.
  if [[ -L "$manifest" ]] || ! node --input-type=module - "$manifest" <<'JS'
import fs from 'node:fs';
const p=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
if(p.workspaces||p.overrides||p.bundleDependencies||p.bundledDependencies)process.exit(1);
for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies']){
  for(const value of Object.values(p[field]??{})){
    if(typeof value!=='string'||!(/^[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/).test(value))process.exit(1);
  }
}
JS
  then
    printf '%s\tunknown\tunknown\tUNSUPPORTED_MANIFEST\n' "$manifest" >> "$out/inventory.tsv"
    fail=1; continue
  fi
  cp -- "$manifest" "$pkg/package.json"
  lock=committed
  if git ls-files --error-unmatch "$dir/package-lock.json" >/dev/null 2>&1; then
    if [[ -L "$dir/package-lock.json" ]]; then
      printf '%s\tinvalid\tunknown\tSYMLINK_LOCK\n' "$manifest" >> "$out/inventory.tsv"
      fail=1; continue
    fi
    cp -- "$dir/package-lock.json" "$pkg/package-lock.json"
    if ! node --input-type=module - "$pkg/package-lock.json" <<'JS'
import fs from 'node:fs';
const l=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
if(l.lockfileVersion!==3||!l.packages)process.exit(1);
for(const [name,p] of Object.entries(l.packages)){
  if(!name)continue;
  if(p.link||typeof p.resolved!=='string'||!p.resolved.startsWith('https://registry.npmjs.org/')||typeof p.integrity!=='string')process.exit(1);
}
JS
    then
      printf '%s\tinvalid\tunknown\tUNSUPPORTED_LOCK\n' "$manifest" >> "$out/inventory.tsv"
      fail=1; continue
    fi
  else
    lock=missing
    fail=1
  fi
  if ! (cd "$pkg" && npm install --package-lock-only --ignore-scripts --no-audit --no-fund > "$dest/resolve.log" 2>&1); then
    printf '%s\t%s\tunknown\tRESOLUTION_FAILED\n' "$manifest" "$lock" >> "$out/inventory.tsv"
    # Print only allowlisted npm error-code syntax, never raw registry output.
    grep -Eo 'npm error code [A-Z][A-Z0-9_]{1,40}' "$dest/resolve.log" | sort -u || true
    fail=1; continue
  fi
  cp -- "$pkg/package-lock.json" "$dest/package-lock.json"
  if [[ "$lock" == committed ]] && ! cmp -s "$dir/package-lock.json" "$pkg/package-lock.json"; then
    lock=drift
    fail=1
  fi
  # npm audit may return nonzero for findings; parse the structured response instead.
  (cd "$pkg" && npm audit --omit=dev --json > "$dest/audit-production.json" 2> "$dest/audit-production.stderr") || true
  (cd "$pkg" && npm audit --json > "$dest/audit-all.json" 2> "$dest/audit-all.stderr") || true
  result=PASS
  if ! high="$(node --input-type=module - "$dest/audit-production.json" "$dest/audit-all.json" <<'JS'
import fs from 'node:fs';
const reports=process.argv.slice(2).map(p=>JSON.parse(fs.readFileSync(p,'utf8')));
for(const r of reports){
  const v=r.metadata?.vulnerabilities;
  if(r.error||!v||!['info','low','moderate','high','critical','total'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0))process.exit(1);
}
const v=reports[0].metadata.vulnerabilities;
console.log(v.high+v.critical);
JS
  )"; then
    high=unknown
    result=AUDIT_FAILED
    fail=1
  elif [[ "$high" != 0 ]]; then
    result=HIGH_OR_CRITICAL
    fail=1
  fi
  if ! (cd "$pkg" && npm sbom --package-lock-only --sbom-format cyclonedx > "$dest/sbom.cdx.json" 2> "$dest/sbom.stderr"); then
    result=SBOM_FAILED
    fail=1
  fi
  if [[ "$lock" != committed && "$result" == PASS ]]; then result=LOCK_REQUIRED; fi
  printf '%s\t%s\t%s\t%s\n' "$manifest" "$lock" "$high" "$result" >> "$out/inventory.tsv"
done < "$work/manifests"
cat "$out/inventory.tsv"
if [[ "$count" == 0 ]]; then exit 1; fi
exit "$fail"
