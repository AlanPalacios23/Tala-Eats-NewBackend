#!/usr/bin/env bash
# RC2 rehearsal only: no connection to the persistent pilot or LIVE database.
set -Eeuo pipefail
umask 077
OLD=1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da
REF=f71a96abec7f6f78647c0dff4ab9cef8052c5a9e
HASH=f52a16cd54bda1ca705f21692bb881626a7f6988dc83f7405806cdf258d34ca8
BACKUP="$HOME/.local/share/tala-telegram-lab/backups/predeploy-db3QOj"
BIN=/usr/lib/postgresql/18/bin
[[ "$(id -u)" != 0 ]]
REVIEW=""
for DIR in "$HOME"/tala-rc2-review.*; do
  if [[ -d "$DIR" ]] && [[ "$(git -C "$DIR" rev-parse HEAD 2>/dev/null)" == "$REF" ]]; then REVIEW="$DIR"; break; fi
done
[[ -n "$REVIEW" ]]; cd "$REVIEW"
node scripts/telegram-kali-backup-verify.mjs "$BACKUP" "$REF" "$HASH"
# No new rehearsal while an earlier disposable instance is still stopping.
for PREV in "$HOME"/tala-rc2-rehearsal.*; do
  [[ -d "$PREV/data" && ! -L "$PREV" && ! -L "$PREV/data" ]] || continue
  if "$BIN/pg_ctl" -D "$PREV/data" status >/dev/null 2>&1; then
    "$BIN/pg_ctl" -D "$PREV/data" -m fast -w -t 300 stop || { echo PRIOR_REHEARSAL_STILL_STOPPING; exit 1; }
  fi
done
if ss -H -ltn 'sport = :15467' | grep -q .; then echo REHEARSAL_PORT_BUSY; exit 1; fi
TMP=$(mktemp -d "$HOME/tala-rc2-rehearsal.XXXXXX")
cleanup(){
  local rc=$?
  if "$BIN/pg_ctl" -D "$TMP/data" status >/dev/null 2>&1; then
    "$BIN/pg_ctl" -D "$TMP/data" -m fast -w -t 300 stop || echo REHEARSAL_STOP_PENDING
  fi
  printf 'REHEARSAL_REPORT_DIR=%s\nREHEARSAL_EXIT=%s\n' "$TMP" "$rc"
}
trap cleanup EXIT
node --input-type=module - "$OLD" "$REF" "$TMP" <<'NODE'
import { loadMigrationManifest } from './scripts/telegram-kali-migration-history.mjs';
import { writeFileSync } from 'node:fs';
const [old,ref,tmp]=process.argv.slice(2);
const a=loadMigrationManifest(old),b=loadMigrationManifest(ref);
const previous=new Map(a.databases.flatMap(g=>g.files.map(f=>[f.path,f.sha256])));
const next=new Map(b.databases.flatMap(g=>g.files.map(f=>[f.path,f.sha256])));
if(previous.size!==102||next.size!==133||[...previous].some(([p,h])=>next.get(p)!==h))throw Error('BASELINE_MISMATCH');
const lines=(m,filter)=>m.databases.flatMap(g=>g.files.filter(filter).map(f=>g.db+'\t'+f.path)).join('\n')+'\n';
writeFileSync(tmp+'/baseline.tsv',lines(a,()=>true));
writeFileSync(tmp+'/pending.tsv',lines(b,f=>!previous.has(f.path)));
writeFileSync(tmp+'/dbs.txt',b.databases.map(g=>g.db).join('\n')+'\n');
NODE
mkdir -m 700 "$TMP/socket"
PASSWORD="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
printf '%s\n' "$PASSWORD" > "$TMP/init.pw"
"$BIN/initdb" -D "$TMP/data" --username=tala_telegram_lab --auth-local=scram-sha-256 --auth-host=scram-sha-256 --pwfile="$TMP/init.pw" > "$TMP/init.log"
rm "$TMP/init.pw"
# fsync disabled ONLY on this throwaway reference cluster; production unchanged.
"$BIN/pg_ctl" -D "$TMP/data" -l "$TMP/postgres.log" -o "-p 15467 -c listen_addresses=127.0.0.1 -c unix_socket_directories=$TMP/socket -c fsync=off" -w -t 300 start
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=127.0.0.1 PGPORT=15467 PGUSER=tala_telegram_lab PGDATABASE=postgres PGPASSWORD="$PASSWORD"
unset PASSWORD
psql="$BIN/psql"
[[ "$("$psql" -XqAt -v ON_ERROR_STOP=1 -c "SELECT (inet_server_addr()=inet '127.0.0.1' AND inet_server_port()=15467)::text")" == true ]]
# Replay the exact old version first using genuine database names (SQL guards).
[[ "$("$psql" -XqAt -v ON_ERROR_STOP=1 -c 'SHOW data_directory')" == "$TMP/data" ]]
while IFS= read -r DB; do
  [[ "$DB" =~ ^tala_[a-z_]+_v2_test$ ]]
  "$BIN/createdb" "$DB"
done < "$TMP/dbs.txt"
while IFS=$'\t' read -r DB FILE; do
  git show "$OLD:$FILE" | "$psql" -Xq -v ON_ERROR_STOP=1 -d "$DB" >>"$TMP/baseline.log" 2>&1 || { echo "BASELINE_FAILED=$FILE"; tail -n 4 "$TMP/baseline.log"; exit 2; }
done < "$TMP/baseline.tsv"
dump_schema(){
  "$BIN/pg_dump" --schema-only --no-owner --no-privileges --dbname="$1" | sed -E '/^\\(un)?restrict /d; /^--/d; /^[[:space:]]*$/d'
}
while IFS= read -r DB; do
  dump_schema "$DB" > "$TMP/$DB.expected.sql"
  # Only disposable DBs on the verified private socket; restore the actual archive.
  [[ "$("$psql" -XqAt -v ON_ERROR_STOP=1 -c 'SHOW data_directory')" == "$TMP/data" ]]
  "$BIN/dropdb" "$DB"
  "$BIN/createdb" "$DB"
  "$BIN/pg_restore" --exit-on-error --single-transaction --dbname="$DB" "$BACKUP/$DB.dump" > "$TMP/$DB.restore.log" 2>&1
done < "$TMP/dbs.txt"
MISMATCH=0
while IFS= read -r DB; do
  dump_schema "$DB" > "$TMP/$DB.actual.sql"
  if diff -u "$TMP/$DB.expected.sql" "$TMP/$DB.actual.sql" > "$TMP/$DB.diff"; then
    echo "BASELINE_SCHEMA_MATCH=$DB"
  else
    echo "BASELINE_SCHEMA_REVIEW=$DB"; MISMATCH=$((MISMATCH+1))
  fi
done < "$TMP/dbs.txt"
COUNT=0
while IFS=$'\t' read -r DB FILE; do
  git show "$REF:$FILE" | "$psql" -Xq -v ON_ERROR_STOP=1 -d "$DB" >>"$TMP/forward.log" 2>&1 || { echo "REHEARSAL_FAILED=$FILE"; tail -n 4 "$TMP/forward.log"; exit 2; }
  COUNT=$((COUNT+1))
  echo "REHEARSAL_PASS=$FILE"
done < "$TMP/pending.tsv"
[[ "$COUNT" == 31 ]]
echo "REHEARSAL_MIGRATIONS_PASS=$COUNT"
echo "BASELINE_SCHEMA_REVIEW_COUNT=$MISMATCH"
echo "PERSISTENT_PILOT_WRITES=0"
echo "HISTORY_APPROVAL_REQUIRED=true"
# Retain private comparison evidence; stop cluster (trap) and remove only its disposable data after clean shutdown.
"$BIN/pg_ctl" -D "$TMP/data" -m fast -w -t 300 stop
rm -rf -- "$TMP/data"
