'use strict';
// Experimental adapter only. No credentials, default connection or schema creation.
const {isDeepStrictEqual}=require('node:util'),{BoundedPostgresExecutor}=require('../r85-postgres-queue.cjs');
const wire=require('./native-request.cjs');
const {codeQuery,verifyInstalledCode}=require('./function-code.cjs'),{schemaQuery,verifyInstalledSchema}=require('./schema-pin.cjs');
function validateAttestation({codePin,approvedCodePinDigest,schemaPin,approvedSchemaPinDigest}){
 verifyInstalledCode(codePin,codePin,{approvedPinDigest:approvedCodePinDigest});verifyInstalledSchema(schemaPin,schemaPin,{approvedSchemaPinDigest});
 if(!isDeepStrictEqual(codePin.sourceHashes,schemaPin.sourceHashes))throw Error('NATIVE_ATTESTATION_SOURCES');
 return structuredClone({codePin,approvedCodePinDigest,schemaPin,approvedSchemaPinDigest});
}
const OUTPUT_LIMIT=40000000;
const startupSql=`/* R83_READ */ /* R85_V3_STARTUP */
BEGIN READ ONLY;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
WITH tables AS (
 SELECT c.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='lightingai_r85_v3' AND c.relname IN ('control','ledger','blobs','protected_unknown')
), functions AS (
 SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='lightingai_r85_v3'
)
SELECT json_build_object('database',current_database(),'user',current_user,
 'fsync',current_setting('fsync'),'fullPageWrites',current_setting('full_page_writes'),
 'synchronousCommit',current_setting('synchronous_commit'),'primary',NOT pg_is_in_recovery(),
 'roleSafe',(SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_catalog.pg_roles WHERE rolname=current_user),
 'ownerMember',pg_has_role(current_user,'lightingai_r85_owner','MEMBER'),
 'schemaCreate',has_schema_privilege(current_user,'lightingai_r85_v3','CREATE'),
 'legacyWrite',has_table_privilege(current_user,'lightingai_r7_v1.ledger','UPDATE') OR has_any_column_privilege(current_user,'lightingai_r7_v1.ledger','UPDATE'),
 'tableCount',(SELECT count(*) FROM tables WHERE relkind='r' AND relpersistence='p' AND pg_get_userbyid(relowner)='lightingai_r85_owner'),
 'directTableAccess',(SELECT COALESCE(bool_or(has_table_privilege(current_user,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,oid,'SELECT,INSERT,UPDATE,REFERENCES')),true) FROM tables),
 'extraFunctionAccess',EXISTS(SELECT 1 FROM functions WHERE NOT (proname IN ('commit_request','read_metadata','read_blob') AND pronargs=1 AND oidvectortypes(proargtypes)='jsonb') AND has_function_privilege(current_user,oid,'EXECUTE')),
 'functions',(SELECT json_agg(json_build_object('name',proname,'owner',pg_get_userbyid(proowner),'definer',prosecdef,'config',proconfig,
  'publicExecute',EXISTS(SELECT 1 FROM aclexplode(COALESCE(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),
  'runtimeExecute',has_function_privilege(current_user,oid,'EXECUTE')) ORDER BY proname)
 FROM functions WHERE proname IN ('commit_request','read_metadata','read_blob') AND pronargs=1 AND oidvectortypes(proargtypes)='jsonb'));
COMMIT;`;
function verifyStartupFacts(facts){
 if(!facts||facts.database!=='lightingai_r85_mock'||facts.user!=='lightingai_r85_runtime'||facts.fsync!=='on'||facts.fullPageWrites!=='on'||facts.synchronousCommit!=='on'||facts.primary!==true||facts.roleSafe!==true||facts.ownerMember!==false||facts.schemaCreate!==false||facts.legacyWrite!==false||facts.tableCount!==4||facts.directTableAccess!==false||facts.extraFunctionAccess!==false||!Array.isArray(facts.functions)||facts.functions.length!==3)throw Error('NATIVE_STARTUP_CONTEXT');
 if(facts.functions.map(f=>f.name).sort().join(',')!=='commit_request,read_blob,read_metadata')throw Error('NATIVE_STARTUP_FUNCTIONS');
 for(const f of facts.functions)if(f.owner!=='lightingai_r85_owner'||f.definer!==true||f.publicExecute!==false||f.runtimeExecute!==true||!Array.isArray(f.config)||f.config.length!==1||!/^search_path=pg_catalog,\s*pg_temp$/.test(f.config[0]))throw Error('NATIVE_STARTUP_FUNCTIONS');return true;
}
class NativeStore{
 constructor({executor,epoch,protectedJobs,attestation=null}={}){
  if(!(executor instanceof BoundedPostgresExecutor))throw Error('NATIVE_BOUNDED_EXECUTOR_REQUIRED');wire.buildMetadataRead({epoch});
  if(!Array.isArray(protectedJobs)||protectedJobs.length!==2||new Set(protectedJobs.map(j=>j.id)).size!==2||protectedJobs.some(j=>!j.snapshot||j.snapshot.id!==j.id||j.snapshot.state!=='UNKNOWN'||j.snapshot.reservationState!=='HELD'||j.snapshot.maximumMicro!==25))throw Error('NATIVE_PROTECTED_POLICY');
  this.attestation=attestation===null?null:validateAttestation(attestation);this.attestationVerified=false;
  this.executor=executor;this.epoch=epoch;this.protectedJobs=structuredClone(protectedJobs);this.state='NEW';this.uncertain=false;this.initializing=null;
 }
 check(){if(this.state!=='READY')throw Error('NATIVE_STORE_NOT_READY')}
 fail(uncertain=false){this.uncertain||=uncertain;this.attestationVerified=false;this.state='FAULT';this.executor.stop('NATIVE_STORE_STOPPED')}
 encodeResponse(value){const raw=JSON.stringify(value);if(typeof raw!=='string'||Buffer.byteLength(raw)+1>OUTPUT_LIMIT)throw Error('NATIVE_OUTPUT_LIMIT');return raw}
 async metadata(){const response=await this.executor.run(wire.buildMetadataRead({epoch:this.epoch}).sql);return wire.parseMetadataRead(this.encodeResponse(response),{epoch:this.epoch})}
 initialize(){
  if(this.state==='FAULT'||this.state==='CLOSED')return Promise.reject(Error('NATIVE_STORE_NOT_READY'));
  if(this.initializing)return this.initializing;
  if(this.state!=='NEW')return Promise.reject(Error('NATIVE_STORE_NOT_READY'));
  this.state='STARTING';this.initializing=(async()=>{try{
   verifyStartupFacts(await this.executor.run(startupSql));
   if(this.attestation){const a=this.attestation;verifyInstalledCode(a.codePin,await this.executor.run(codeQuery),{approvedPinDigest:a.approvedCodePinDigest});verifyInstalledSchema(a.schemaPin,await this.executor.run(schemaQuery),{approvedSchemaPinDigest:a.approvedSchemaPinDigest})}
   const result=await this.metadata();
   for(const job of this.protectedJobs)if(!isDeepStrictEqual(result.metadata.jobs[job.id],job.snapshot))throw Error('NATIVE_PROTECTED_POLICY');
   if(this.state!=='STARTING')throw Error('NATIVE_STORE_NOT_READY');this.attestationVerified=this.attestation!==null;this.state='READY';return true;
  }catch{this.fail();throw Error('NATIVE_STARTUP_FAILED')}})();return this.initializing;
 }
 async readMetadata(){this.check();try{const result=await this.metadata();this.check();return result}catch{this.fail();throw Error('LEDGER_UNAVAILABLE')}}
 async readBlob(ref){
  this.check();const request=wire.buildBlobRead({epoch:this.epoch,ref});if(4*Math.ceil(ref.byteLength/3)+1024>OUTPUT_LIMIT)throw Error('NATIVE_OUTPUT_LIMIT');
  try{const response=await this.executor.run(request.sql);this.check();return wire.parseBlobRead(this.encodeResponse(response),{epoch:this.epoch,ref})}catch{this.fail();throw Error('LEDGER_UNAVAILABLE')}
 }
 async commit(expectedVersion,metadata,newBlobs){
  this.check();const request=wire.buildAtomicCommit({epoch:this.epoch,expectedVersion,metadata,newBlobs});
  if(Buffer.byteLength(JSON.stringify(JSON.stringify(metadata)))+1024>OUTPUT_LIMIT)throw Error('NATIVE_OUTPUT_LIMIT');
  try{const response=await this.executor.run(request.sql);this.check();
   if(!response||response.protocol!==1||response.epoch!==this.epoch||typeof response.committed!=='boolean')throw Error('NATIVE_COMMIT_RESPONSE');
   if(response.committed===false){if(response.version!==null)throw Error('NATIVE_COMMIT_RESPONSE');return false}
   if(response.version!==expectedVersion+1)throw Error('NATIVE_COMMIT_RESPONSE');return true;
  }catch{this.fail(true);throw Error('STORAGE_COMMIT_UNKNOWN')}
 }
 async close(){this.state='CLOSED';this.executor.stop('NATIVE_STORE_CLOSED');await this.executor.drain()}
}
async function openNativeService({executor,epoch,protectedJobs,codePin,approvedCodePinDigest,schemaPin,approvedSchemaPinDigest,serviceOptions={}}={}){
 let attestation;try{attestation=validateAttestation({codePin,approvedCodePinDigest,schemaPin,approvedSchemaPinDigest})}catch{throw Error('NATIVE_STARTUP_FAILED')}
 const store=new NativeStore({executor,epoch,protectedJobs,attestation});
 try{await store.initialize();const {CompactService}=require('./integrated-service.cjs');return new CompactService({...serviceOptions,store,ownsStore:true})}
 catch{await store.close();throw Error('NATIVE_STARTUP_FAILED')}
}
module.exports={NativeStore,openNativeService,verifyStartupFacts,startupSql,OUTPUT_LIMIT};
