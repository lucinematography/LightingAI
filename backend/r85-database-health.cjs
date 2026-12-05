'use strict';
// Runtime availability/settings probe only. Startup and business reads still
// validate the complete ledger payload, digest and financial state.
async function checkDatabaseHealth(executor){
 try{
  const row=await executor.run(`/* R83_READ */ /* R85_HEALTH_METADATA */
BEGIN READ ONLY;
SET LOCAL statement_timeout='2000ms';
SET LOCAL lock_timeout='1000ms';
SELECT json_build_object('schemaVersion',m.schema_version,'ledgerVersion',l.version,
 'digestShape',l.digest ~ '^[a-f0-9]{64}$','fsync',current_setting('fsync'),
 'fullPageWrites',current_setting('full_page_writes'),'synchronousCommit',current_setting('synchronous_commit'),
 'permanent',c.relpersistence='p','primary',NOT pg_is_in_recovery())
FROM lightingai_r7_v1.ledger l JOIN lightingai_r7_v1.schema_meta m ON m.schema_version=1
JOIN pg_class c ON c.oid='lightingai_r7_v1.ledger'::regclass WHERE l.id=1;
COMMIT;`);
  if(!row||row.schemaVersion!==1||!Number.isSafeInteger(row.ledgerVersion)||row.ledgerVersion<0||row.digestShape!==true||row.fsync!=='on'||row.fullPageWrites!=='on'||row.synchronousCommit!=='on'||row.permanent!==true||row.primary!==true)throw Error();
  return true;
 }catch{throw Error('R85_DATABASE_NOT_READY')}
}
module.exports={checkDatabaseHealth};
