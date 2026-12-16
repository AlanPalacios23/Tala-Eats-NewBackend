/** Transactional migration journal builder for reviewed, immutable SQL.
 * Not a shell executor. The only connected caller is the disposable CI rehearsal.
 * Unsupported migration syntax fails closed and requires manual review.
 */
import {createHash} from 'node:crypto';
const deny=()=>{throw Error('MIGRATION_TRANSACTION_DENIED');};
const digest=/^[a-f0-9]{64}$/,sha=/^[a-f0-9]{40}$/;
const pathPattern=/^(?:[a-z0-9_-]+\/)+[0-9]{3}_[a-z0-9_]+\.sql$/;
const dbPattern=/^tala_(?:core|restaurants|users|integration|payments|finance|locations|notifications|security|analytics)_v2_test$/;
// Identify only top-level statements, ignoring PostgreSQL strings, comments and
// dollar-quoted function bodies. Do not guess about transaction boundaries.
export function migrationBody(sql){
 if(typeof sql!=='string'||sql.length>4*1024*1024||sql.includes('\0'))deny();
 const statements=[];let i=0,start=-1,words=[];
 while(i<sql.length){
  const c=sql[i],next=sql[i+1];
  if(/\s/.test(c)){i++;continue;}
  if(c==='-'&&next==='-'){const end=sql.indexOf('\n',i+2);i=end<0?sql.length:end+1;continue;}
  if(c==='/'&&next==='*'){i+=2;let depth=1;while(i<sql.length&&depth){if(sql.slice(i,i+2)==='/*'){depth++;i+=2;}else if(sql.slice(i,i+2)==='*/'){depth--;i+=2;}else i++;}if(depth)deny();continue;}
  if(c==='\\')deny(); // no psql metacommands in source SQL
  if(start<0)start=i;
  if(c===';' ){if(!words.length)deny();statements.push({start,end:i+1,words});start=-1;words=[];i++;continue;}
  if(c==="'"||c==='"'){
   const escape=c==="'"&&/[eE]/.test(sql[i-1]??'')&&!/[a-zA-Z0-9_]/.test(sql[i-2]??'');
   i++;let closed=false;
   while(i<sql.length){if(escape&&sql[i]==='\\'){i+=2;continue;}if(sql[i]===c){if(sql[i+1]===c){i+=2;continue;}i++;closed=true;break;}i++;}
   if(!closed)deny();words.push('@quoted');continue;
  }
  if(c==='$'){const m=/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/.exec(sql.slice(i));if(m){const end=sql.indexOf(m[0],i+m[0].length);if(end<0)deny();i=end+m[0].length;words.push('@quoted');continue;}}
  const word=/^[A-Za-z_][A-Za-z_0-9$]*/.exec(sql.slice(i));if(word){words.push(word[0].toUpperCase());i+=word[0].length;}else{words.push(c);i++;}
 }
 if(start!==-1||statements.length<3||statements[0].words.join(' ')!=='BEGIN'||statements.at(-1).words.join(' ')!=='COMMIT')deny();
 for(const {words:w} of statements.slice(1,-1)){
  if(!['CREATE','ALTER','DROP','INSERT','UPDATE','DELETE','GRANT','REVOKE','DO','SELECT','COMMENT','SET','TRUNCATE'].includes(w[0]))deny();
  if(w[0]==='SET'&&['TRANSACTION','SESSION','STANDARD_CONFORMING_STRINGS'].includes(w[1]))deny();
  if(['CREATE','DROP','ALTER'].includes(w[0])&&['DATABASE','TABLESPACE','SYSTEM'].includes(w[1]))deny();
  if(w.includes('CONCURRENTLY'))deny();
 }
 return sql.slice(statements[0].end,statements.at(-1).start);
}
export function buildJournaledMigration({db,file,source,sql,injectRollback=false}){
 if(!dbPattern.test(db??'')||!file||!pathPattern.test(file.path??'')||!sha.test(file.blob??'')||!digest.test(file.sha256??'')||!sha.test(source??'')||createHash('sha256').update(sql).digest('hex')!==file.sha256)deny();
 const body=migrationBody(sql);
 // Values interpolated below are restricted identifiers/hashes above.
 // The journal and migration share one commit, including rollback on failure.
 return [
 'BEGIN;',
 "SET LOCAL lock_timeout='10s';",
 "SET LOCAL statement_timeout='120s';",
 "SELECT pg_advisory_xact_lock(hashtextextended('tala-upgrade-journal-v1',0));",
 "DO $guard$ BEGIN IF current_database()<>'"+db+"' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' OR inet_server_port() NOT IN (15451,15465) THEN RAISE EXCEPTION 'MIGRATION_TARGET_DENIED'; END IF; END $guard$;",
 'CREATE SCHEMA IF NOT EXISTS tala_upgrade_audit;',
 'REVOKE ALL ON SCHEMA tala_upgrade_audit FROM PUBLIC;',
 'CREATE TABLE IF NOT EXISTS tala_upgrade_audit.applied_migrations (path text PRIMARY KEY,blob text NOT NULL,sha256 text NOT NULL,source text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp());',
 'REVOKE ALL ON tala_upgrade_audit.applied_migrations FROM PUBLIC;',
 "DO $check$ BEGIN IF EXISTS(SELECT 1 FROM tala_upgrade_audit.applied_migrations WHERE path='"+file.path+"' AND (blob<>'"+file.blob+"' OR sha256<>'"+file.sha256+"')) THEN RAISE EXCEPTION 'MIGRATION_JOURNAL_MISMATCH'; END IF; END $check$;",
 "SELECT EXISTS(SELECT 1 FROM tala_upgrade_audit.applied_migrations WHERE path='"+file.path+"') AS already_applied \\gset",
 '\\if :already_applied',
 '\\echo MIGRATION_JOURNAL_REPLAY',
 '\\else',
 body,
 "INSERT INTO tala_upgrade_audit.applied_migrations(path,blob,sha256,source) VALUES('"+file.path+"','"+file.blob+"','"+file.sha256+"','"+source+"');",
 ...(injectRollback?['SELECT 1/0;']:[]),
 '\\endif',
 'COMMIT;',''
 ].join('\n');
}
