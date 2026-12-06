'use strict';
// Generated into the isolated review package. No IO/listener on import.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{createHash}=require('node:crypto');
const legacy=require('./r85-config.cjs'),{PsqlExecutor}=require('./r7/psql-executor.cjs'),{BoundedPostgresExecutor}=require('./r85-postgres-queue.cjs'),{prepareRuntimeDatabase}=require('./r85-runtime-database.cjs');
const {openNativeService,verifyStartupFacts,startupSql}=require('./r85-v3/native-store.cjs'),{createManagedHandler}=require('./r85-v3/admission.cjs'),{verifyInstalledCode}=require('./r85-v3/function-code.cjs'),{verifyInstalledSchema}=require('./r85-v3/schema-pin.cjs'),{Simulator}=require('./r7/simulator.cjs'),{globalPaidGate}=require('./r7/policy.cjs');
const hash=v=>createHash('sha256').update(v).digest('hex'),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
async function closeResources({quiesce,closeService,closeListener}){let failed=false;for(const close of [quiesce,closeService,closeListener])try{await close()}catch{failed=true}if(failed)throw Error('R85_V3_DRAIN_FAILED')}
async function dispatchManaged(managed,req,res){
 const admission=managed.gate.snapshot();if(admission.state==='OPEN'&&admission.activeRequests>=4){res.writeHead(429,{'Content-Type':'application/json','Retry-After':'2','Cache-Control':'no-store'});res.end('{"error":"REQUEST_CAPACITY_LIMIT"}');return}await managed.handler(req,res);
}
async function probeHealth({executor,ready,healthSql}){
 if(!ready())throw Error('R85_DATABASE_NOT_READY');
 // An in-flight bounded operation already checks the database and faults closed.
 // A health query must not consume the slots needed to finish that operation.
 if(executor.active||executor.queue.length>0)return true;
 verifyStartupFacts(await executor.run(healthSql));
 if(!ready())throw Error('R85_DATABASE_NOT_READY');return true;
}
function readConfig(env){
 const config=legacy.readConfig(env),v3={epoch:env.LIGHTINGAI_R85_V3_EPOCH,codePinDigest:env.LIGHTINGAI_R85_V3_CODE_PIN_DIGEST,schemaPinDigest:env.LIGHTINGAI_R85_V3_SCHEMA_PIN_DIGEST,manifestDigest:env.LIGHTINGAI_R85_V3_MANIFEST_DIGEST,receiptSha256:env.LIGHTINGAI_R85_V3_RECEIPT_SHA256};
 if(!uuid(v3.epoch)||![v3.codePinDigest,v3.schemaPinDigest,v3.manifestDigest,v3.receiptSha256].every(hex)||typeof config.db.sslrootcert!=='string'||!(config.db.sslrootcert==='/etc/ssl/certs/ca-certificates.crt'||config.db.sslrootcert.startsWith('/etc/secrets/'))||config.db.sslrootcert.includes('..')||/[\r\n\x00]/.test(config.db.sslrootcert))throw Error('R85_V3_CONFIGURATION_REQUIRED');
 return {...config,targetServiceId:'srv-dajul06k1f9s739gcp90',v3};
}
function validateEvidence(config,{codePin,schemaPin,receiptBytes}={}){
 if(!Buffer.isBuffer(receiptBytes)||receiptBytes.length<1||receiptBytes.length>1000000||hash(receiptBytes)!==config.v3.receiptSha256)throw Error('R85_ACTIVATION_RECEIPT');let receipt;try{receipt=JSON.parse(receiptBytes.toString('utf8'))}catch{throw Error('R85_ACTIVATION_RECEIPT')}
 verifyInstalledCode(codePin,codePin,{approvedPinDigest:config.v3.codePinDigest});verifyInstalledSchema(schemaPin,schemaPin,{approvedSchemaPinDigest:config.v3.schemaPinDigest});
 if(receipt.format!=='lightingai-r85-activation/1'||receipt.phase!=='ACTIVE'||receipt.database!=='lightingai_r85_mock'||receipt.epoch!==config.v3.epoch||receipt.manifestDigest!==config.v3.manifestDigest||receipt.codePinDigest!==config.v3.codePinDigest||receipt.schemaPinDigest!==config.v3.schemaPinDigest||!Number.isSafeInteger(receipt.sourceVersion)||receipt.sourceVersion<0||![receipt.sourceDigest,receipt.metadataDigest].every(hex)||!Array.isArray(receipt.protectedJobs)||receipt.protectedJobs.length!==2)throw Error('R85_ACTIVATION_RECEIPT');
 return {codePin,schemaPin,receipt};
}
function loadEvidence(config){
 const read=(file,limit)=>{const stat=fs.statSync(file);if(!stat.isFile()||stat.size<1||stat.size>limit)throw Error('R85_EVIDENCE_FILE');const bytes=fs.readFileSync(file);if(bytes.length>limit)throw Error('R85_EVIDENCE_FILE');return bytes};
 try{return {codePin:JSON.parse(read(path.join(__dirname,'r85-v3-pins/code.json'),100000)),schemaPin:JSON.parse(read(path.join(__dirname,'r85-v3-pins/schema.json'),500000)),receiptBytes:read('/etc/secrets/r85-v3-activation.json',1000000)}}catch{throw Error('R85_ACTIVATION_EVIDENCE_REQUIRED')}
}
async function createIntegratedHost({config,evidence,executor}={}){
 if(config?.mode!=='MOCK'||config.targetServiceId!=='srv-dajul06k1f9s739gcp90'||config.db?.database!=='lightingai_r85_mock'||config.db.user!=='lightingai_r85_runtime'||!(executor instanceof BoundedPostgresExecutor))throw Error('R85_V3_CONTEXT');
 globalPaidGate.setBlocked(true);let service;
 try{
  const {codePin,schemaPin,receipt}=validateEvidence(config,evidence);
  service=await openNativeService({executor,epoch:config.v3.epoch,protectedJobs:receipt.protectedJobs,codePin,approvedCodePinDigest:config.v3.codePinDigest,schemaPin,approvedSchemaPinDigest:config.v3.schemaPinDigest,serviceOptions:{provider:new Simulator({scenario:config.scenario})}});
  const store=service.storage.store,initial=await store.readMetadata();if(initial.version<receipt.sourceVersion||initial.version===receipt.sourceVersion&&hash(JSON.stringify(initial.metadata))!==receipt.metadataDigest||initial.metadata.global.budget!==500)throw Error('R85_ACTIVATION_STATE');
  const managed=createManagedHandler({service,auth:config.auth,allowedOrigins:[],serializeRequests:true});let probe=null,closing=false,closePromise=null;
  const ready=()=>!closing&&managed.gate.snapshot().state==='OPEN'&&store.state==='READY'&&!store.uncertain&&executor.accepting;
  const healthSql=startupSql.replace("statement_timeout='10000ms'","statement_timeout='2000ms'").replace("lock_timeout='3000ms'","lock_timeout='1000ms'");
  const checkHealth=()=>probeHealth({executor,ready,healthSql});
  const server=http.createServer(async(req,res)=>{
   const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))};
   const probeId=req.headers['x-lightingai-r85-probe'];if(typeof probeId==='string'&&/^[a-f0-9]{32}$/.test(probeId))require('./r85-request-diagnostic.cjs').observeRequest(req,res);
   if(req.method==='GET'&&req.url==='/api/visual-preview'){json(200,{ok:true,model:require('./r7/provider.cjs').MODEL,quality:'low',environment:'isolated-test',mode:'MOCK',syntheticMock:true,paidBlocked:true});return}
   if(req.method==='GET'&&req.url==='/health'){let timer;try{if(!ready())throw Error();if(!probe)probe=Promise.resolve().then(checkHealth).finally(()=>{probe=null});await Promise.race([probe,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('R85_HEALTH_TIMEOUT')),4500)})]);json(200,{ok:true,service:'LightingAI AI Preview Test',mode:'MOCK',storage:'postgres-cas',ledgerFormat:3,providerPaidBlocked:true,syntheticMock:true})}catch{json(503,{ok:false,error:'R85_DATABASE_NOT_READY',mode:'MOCK',providerPaidBlocked:true})}finally{clearTimeout(timer)}return}
   await dispatchManaged(managed,req,res);
  });server.requestTimeout=15000;server.headersTimeout=10000;
  return {server,service,gate:managed.gate,checkHealth,quiesce:()=>managed.gate.quiesce(),close(){if(!closePromise){closing=true;closePromise=closeResources({quiesce:()=>managed.gate.quiesce(),closeService:async()=>{await Promise.allSettled([...service.pending.values()]);await service.close()},closeListener:()=>new Promise(resolve=>{server.close(resolve);server.closeIdleConnections?.()})})}return closePromise}};
 }catch{if(service){await Promise.allSettled([...service.pending.values()]);await service.close()}else{executor.stop('R85_V3_START_FAILED');await executor.drain()}throw Error('R85_V3_NOT_READY')}
}
async function prepare(config){
 const evidence=loadEvidence(config);validateEvidence(config,evidence);const runtime=prepareRuntimeDatabase(config.db);let raw,executor;
 try{raw=new PsqlExecutor(runtime.db);executor=new BoundedPostgresExecutor(raw,{waitTimeoutMs:5000,prioritizeWrites:true});const host=await createIntegratedHost({config,evidence,executor}),close=host.close;host.close=()=>close().finally(runtime.close);return host}
 catch{try{executor?.stop('R85_V3_START_FAILED');await executor?.drain();await raw?.drain()}finally{runtime.close()}throw Error('R85_V3_NOT_READY')}
}
async function start(env=process.env){
 const config=readConfig(env);legacy.lockEgress();const host=await prepare(config);try{await new Promise((resolve,reject)=>{host.server.once('error',reject);host.server.listen(config.port,'0.0.0.0',resolve)})}catch{await host.close();throw Error('R85_V3_LISTEN_FAILED')}
 console.log(JSON.stringify({event:'r85_started',mode:'MOCK',storage:'postgres-cas',ledgerFormat:3,paidBlocked:true,provider:'local-simulator'}));let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;try{await host.close();process.exitCode=0}catch{process.exitCode=1}};process.once('SIGTERM',stop);process.once('SIGINT',stop);return host;
}
if(require.main===module)start().catch(()=>{console.error(JSON.stringify({event:'r85_start_failed',code:'R85_V3_SAFE_START_FAILURE'}));process.exitCode=1});
module.exports={readConfig,validateEvidence,loadEvidence,createIntegratedHost,closeResources,dispatchManaged,probeHealth,prepare,start};
