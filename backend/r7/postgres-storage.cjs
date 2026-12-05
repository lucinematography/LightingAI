'use strict';
const {createHash}=require('node:crypto');
const hash=s=>createHash('sha256').update(s).digest('hex');
const prefix="SET client_min_messages=warning; SET statement_timeout='10000ms'; SET lock_timeout='3000ms';";
class PostgresStorage {
 constructor({executor,evidence=null,bindPayload=false}={}) {
  if(!executor||typeof executor.run!=='function')throw Error('POSTGRES_EXECUTOR_REQUIRED');
  if(typeof bindPayload!=='boolean')throw Error('POSTGRES_BIND_CONFIG');
  this.bindPayload=bindPayload;
  this.executor=executor;this.evidence=Object.freeze({...evidence});this.available=false;this.closed=false;
 }
 get durability(){return Object.freeze({...this.evidence,kind:'postgres-cas',independentLocalDisk:this.executor.remote===true&&this.evidence.independentLocalDisk===true,verified:!this.closed&&this.available&&this.executor.remote===true&&this.evidence.verified===true})}
 async read() {
  if(this.closed)throw Error('LEDGER_UNAVAILABLE');
  try{
   const r=await this.executor.run(prefix+`/* R83_READ */
SELECT json_build_object('version',l.version,'payload',l.payload,'digest',l.digest,
 'schemaVersion',m.schema_version,'fsync',current_setting('fsync'),
 'fullPageWrites',current_setting('full_page_writes'),'synchronousCommit',current_setting('synchronous_commit'),
 'permanent',c.relpersistence='p','primary',NOT pg_is_in_recovery())
FROM lightingai_r7_v1.ledger l JOIN lightingai_r7_v1.schema_meta m ON m.schema_version=1
JOIN pg_class c ON c.oid='lightingai_r7_v1.ledger'::regclass WHERE l.id=1;`);
   if(!r||r.schemaVersion!==1||!Number.isSafeInteger(r.version)||r.version<0||typeof r.payload!=='string'||Buffer.byteLength(r.payload)>32000000||hash(r.payload)!==r.digest)throw Error('LEDGER_INTEGRITY');
   const state=JSON.parse(r.payload);
   if(r.fsync!=='on'||r.fullPageWrites!=='on'||r.synchronousCommit!=='on'||r.permanent!==true||r.primary!==true)throw Error('LEDGER_DURABILITY_SETTINGS');
   this.available=true;return {version:r.version,state,digest:r.digest};
  }catch(e){this.available=false;if(e.message==='LEDGER_INTEGRITY'||e.message==='LEDGER_DURABILITY_SETTINGS')throw e;throw Error('LEDGER_UNAVAILABLE')}
 }
 async assertAvailable(){await this.read();return true}
 async compareAndSwap(version,state) {
  if(this.closed)throw Error('LEDGER_UNAVAILABLE');
  if(!Number.isSafeInteger(version)||version<0||version>=Number.MAX_SAFE_INTEGER)throw Error('LEDGER_VERSION');
  const payload=JSON.stringify(state);if(typeof payload!=='string'||Buffer.byteLength(payload)>32000000)throw Error('LEDGER_CAPACITY_LIMIT');
  // Only encoded data and a validated integer enter SQL. UTF-8 JSON is kept as
  // text (JSONB would reorder keys and invalidate the original SHA digest).
  const data=Buffer.from(payload).toString('base64'),digest=hash(payload);
  try{
   const r=await this.executor.run(prefix+`/* R83_CAS */
BEGIN;
SET LOCAL synchronous_commit=on;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM lightingai_r7_v1.schema_meta WHERE schema_version=1)
 OR NOT EXISTS (SELECT 1 FROM lightingai_r7_v1.ledger WHERE id=1)
 THEN RAISE EXCEPTION 'ledger missing'; END IF;
END $$;
WITH changed AS (
 UPDATE lightingai_r7_v1.ledger SET version=version+1,
 payload=convert_from(decode(${this.bindPayload?'$1::text':"'"+data+"'"},'base64'),'UTF8'), digest = '${digest}'
 WHERE id=1 AND version = ${version} RETURNING version
)
SELECT json_build_object('committed',EXISTS(SELECT 1 FROM changed),'version',(SELECT version FROM changed))${this.bindPayload?"\n\\bind '"+data+"'\n\\g":';'}
COMMIT;`);
   if(r?.committed===false){this.available=true;return false}
   if(r?.committed!==true||r.version!==version+1)throw Error();
   this.available=true;return true;
  }catch{this.available=false;throw Error('STORAGE_COMMIT_UNKNOWN')}
 }
 async close(){this.closed=true;this.available=false;await this.executor.drain?.()}
}
module.exports={PostgresStorage};
