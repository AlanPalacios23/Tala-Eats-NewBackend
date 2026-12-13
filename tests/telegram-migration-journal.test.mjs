import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {migrationBody,buildJournaledMigration} from '../scripts/telegram-migration-journal.mjs';
test('journal preserves dollar-quoted SQL and binds exact content to one transaction',()=>{
 const sql="-- BEGIN;\nBEGIN;\nDO $fn$ BEGIN PERFORM 'COMMIT;'; END $fn$;\nCREATE TABLE t (x text DEFAULT 'a; b');\nCOMMIT;\n";
 const file={path:'migrations/001_fixture.sql',blob:'a'.repeat(40),sha256:createHash('sha256').update(sql).digest('hex')};
 const result=buildJournaledMigration({db:'tala_core_v2_test',file,source:'b'.repeat(40),sql});
 assert.ok(result.includes(migrationBody(sql)));assert.match(result,/pg_advisory_xact_lock/);assert.match(result,/MIGRATION_JOURNAL_REPLAY/);assert.ok(result.indexOf('INSERT INTO tala_upgrade_audit.applied_migrations')<result.lastIndexOf('COMMIT;'));
 assert.throws(()=>buildJournaledMigration({db:'tala_core_v2_test',file,source:'b'.repeat(40),sql:sql+'--changed'}),/DENIED/);
});
test('unsupported transaction controls, psql commands and nontransactional DDL fail closed',()=>{
 for(const sql of ['CREATE TABLE t(i int);','BEGIN; CREATE TABLE t(i int); COMMIT; BEGIN; SELECT 1; COMMIT;','BEGIN; ROLLBACK; SELECT 1; COMMIT;','BEGIN; CREATE DATABASE x; COMMIT;','BEGIN; CREATE INDEX CONCURRENTLY idx ON t(i); COMMIT;','BEGIN;\n\\connect postgres\nSELECT 1; COMMIT;','BEGIN; SELECT 1; COMMIT; SELECT 2;','BEGIN; SELECT 1; /* unclosed COMMIT;'])assert.throws(()=>migrationBody(sql),/DENIED/,sql);
});
