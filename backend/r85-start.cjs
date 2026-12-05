'use strict';
const {createHost}=require('./r7/host.cjs');
const {PostgresStorage}=require('./r7/postgres-storage.cjs');
const {PsqlExecutor}=require('./r7/psql-executor.cjs');
const {Service}=require('./r7/service.cjs');
const {Simulator}=require('./r7/simulator.cjs');
const {globalPaidGate}=require('./r7/policy.cjs');
const {prepareRuntimeDatabase}=require('./r85-runtime-database.cjs');
const {BoundedPostgresExecutor}=require('./r85-postgres-queue.cjs');
const {checkDatabaseHealth}=require('./r85-database-health.cjs');

// Candidate only: no listener, key read, migration or DB IO on import.
function readConfig(env){
 if((env.LIGHTINGAI_R85_MODE||'MOCK')!=='MOCK')throw Error('R85_MOCK_ONLY');
 if(env.RENDER_SERVICE_ID!=='srv-dajul06k1f9s739gcp90')throw Error('R85_TARGET_SERVICE_MISMATCH');
 const required=['LIGHTINGAI_R85_JWT_SECRET','LIGHTINGAI_R85_DB_HOST','LIGHTINGAI_R85_DB_NAME','LIGHTINGAI_R85_DB_USER','LIGHTINGAI_R85_DB_PASSFILE'];
 for(const name of required)if(typeof env[name]!=='string'||!env[name]||/[\r\n\x00]/.test(env[name]))throw Error('R85_CONFIGURATION_REQUIRED');
 if(env.LIGHTINGAI_R85_DB_NAME!=='lightingai_r85_mock'||env.LIGHTINGAI_R85_DB_USER!=='lightingai_r85_runtime'||!env.LIGHTINGAI_R85_DB_APPROVAL_ID)throw Error('R85_ISOLATED_DATABASE_PROOF_REQUIRED');
 if(Buffer.byteLength(env.LIGHTINGAI_R85_JWT_SECRET)<32)throw Error('R85_AUTH_SECRET_TOO_SHORT');
 const port=Number(env.PORT||10000),dbPort=Number(env.LIGHTINGAI_R85_DB_PORT||5432);
 if(!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(dbPort)||dbPort<1||dbPort>65535)throw Error('R85_PORT_INVALID');
 const scenario=env.LIGHTINGAI_R85_MOCK_SCENARIO||'success';
 if(!['success','timeout','unavailable','invalid-image'].includes(scenario))throw Error('R85_SCENARIO_INVALID');
 return {port,scenario,mode:'MOCK',auth:{key:Buffer.from(env.LIGHTINGAI_R85_JWT_SECRET),issuer:'lightingai-r85-staging',audience:'lightingai-r7'},db:{binary:env.LIGHTINGAI_R85_PSQL_PATH||'psql',host:env.LIGHTINGAI_R85_DB_HOST,port:dbPort,database:env.LIGHTINGAI_R85_DB_NAME,user:env.LIGHTINGAI_R85_DB_USER,passfile:env.LIGHTINGAI_R85_DB_PASSFILE,sslmode:'verify-full',sslrootcert:env.LIGHTINGAI_R85_DB_CA||undefined,allowRemote:true,timeoutMs:15000,route:'external-verified'}};
}
function lockEgress(){
 const audit={blockedAttempts:0};
 globalThis.fetch=async()=>{audit.blockedAttempts++;throw Error('R85_HTTP_EGRESS_DISABLED')};
 for(const name of ['node:http','node:https']){const mod=require(name);for(const method of ['request','get'])mod[method]=function(){audit.blockedAttempts++;throw Error('R85_HTTP_EGRESS_DISABLED')}}
 return audit;
}
async function validateService(service){
 const b=await service.budget({subject:'r85-readiness',tenantId:'system'});
 if(b.mode!=='MOCK'||b.currency!=='TEST')throw Error('R85_LEDGER_MODE');
 return b;
}
function attachStagingRoutes(host,{checkHealth=()=>validateService(host.service),healthTimeoutMs=3000}={}){
 if(typeof checkHealth!=='function'||!Number.isInteger(healthTimeoutMs)||healthTimeoutMs<1||healthTimeoutMs>4500)throw Error('R85_HEALTH_CONFIG');
 const previous=host.server.listeners('request');host.server.removeAllListeners('request');let probe=null;
 host.server.on('request',async(req,res)=>{
  const probeId=req.headers?.['x-lightingai-r85-probe'];
  if(typeof probeId==='string'&&/^[a-f0-9]{32}$/.test(probeId))require('./r85-request-diagnostic.cjs').observeRequest(req,res);
  if(req.method==='GET'&&req.url==='/api/visual-preview'){
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
   res.end(JSON.stringify({ok:true,model:require('./r7/provider.cjs').MODEL,quality:'low',environment:'isolated-test',mode:'MOCK',syntheticMock:true,paidBlocked:true}));return;
  }
  if(req.method==='GET'&&req.url==='/health'){
   let timer;try{if(!probe)probe=Promise.resolve().then(checkHealth).finally(()=>{probe=null});await Promise.race([probe,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('R85_HEALTH_TIMEOUT')),healthTimeoutMs)})]);res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:true,service:'LightingAI AI Preview Test',mode:'MOCK',storage:'postgres-cas',providerPaidBlocked:true,syntheticMock:true}))}catch{res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:false,error:'R85_DATABASE_NOT_READY',mode:'MOCK',providerPaidBlocked:true}))}finally{clearTimeout(timer)}return;
  }
  for(const fn of previous)fn.call(host.server,req,res);
 });return host;
}
async function drainHost(host){
 await new Promise(resolve=>host.server.close(resolve));
 await Promise.allSettled([...host.service.pending.values()]);
 await host.service.close();
}
async function configurePrivateRoute(executor,internalHost,lookup=require('node:dns').promises.lookup){
 if(!internalHost)return;
 if(internalHost!=='dpg-db94m0g473hc73b0t92g-a')throw Error('R85_INTERNAL_TARGET_MISMATCH');
 const resolved=await lookup(internalHost,{family:4});const p=String(resolved.address).split('.').map(Number);
 const privateAddress=p.length===4&&p.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&(p[0]===10||p[0]===172&&p[1]>=16&&p[1]<=31||p[0]===192&&p[1]===168);
 if(!privateAddress)throw Error('R85_PRIVATE_ADDRESS_REQUIRED');
 // TCP uses the private address; PGHOST retains the approved certificate name and passfile match.
 executor.env.PGHOSTADDR=resolved.address;
}
async function prepare(config,stage=()=>{}){
 globalPaidGate.setBlocked(true);
 if(config.mode!=='MOCK')throw Error('R85_MOCK_ONLY');
 stage('RUNTIME_PASSFILE');
 const runtime=prepareRuntimeDatabase(config.db);
 let storage;
 try{
  stage('DATABASE_CLIENT_CONFIGURATION');
  const postgres=new PsqlExecutor({...runtime.db,onDiagnostic:({category,operation})=>console.error(JSON.stringify({event:'r85_database_transport_failure',category,operation}))});
  const executor=new BoundedPostgresExecutor(postgres,{waitTimeoutMs:5000,prioritizeWrites:true,onDiagnostic:({category,operation})=>console.error(JSON.stringify({event:'r85_database_admission_failure',category,operation}))});storage=new PostgresStorage({executor,bindPayload:true});
  stage('DATABASE_SCHEMA_READ');
  await storage.assertAvailable(); // Missing schema is a deployment blocker, never auto-create/adopt.
  const service=new Service({storage,provider:new Simulator({scenario:config.scenario}),mode:'MOCK',globalPaidBlocked:true,budgetMicro:50,globalBudgetMicro:500,maximumRequestMicro:25});
  stage('DATABASE_LEDGER_VALIDATION');
  await validateService(service);
  const host=attachStagingRoutes(createHost({service,auth:config.auth,allowedOrigins:[]}),{checkHealth:()=>checkDatabaseHealth(executor),healthTimeoutMs:4500});host.close=()=>drainHost(host).finally(runtime.close);return host;
 }catch{try{await storage?.close()}finally{runtime.close()}throw Error('R85_DATABASE_NOT_READY')}
}
async function start(env=process.env){
 const config=readConfig(env);lockEgress();
 const host=await prepare(config);
 await new Promise((resolve,reject)=>{host.server.once('error',reject);host.server.listen(config.port,'0.0.0.0',resolve)});
 console.log(JSON.stringify({event:'r85_started',mode:'MOCK',storage:'postgres-cas',paidBlocked:true,provider:'local-simulator',legacyPaidRouteExposed:false}));
 let stopping=false;const shutdown=async()=>{if(stopping)return;stopping=true;try{await host.close();process.exitCode=0}catch{process.exitCode=1}};
 process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);return host;
}
if(require.main===module)start().catch(()=>{console.error(JSON.stringify({event:'r85_start_failed',code:'R85_SAFE_START_FAILURE'}));process.exitCode=1});
module.exports={readConfig,lockEgress,prepare,start,validateService,attachStagingRoutes,drainHost,configurePrivateRoute};
