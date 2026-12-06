'use strict';
const {NativeStore}=require('./native-store.cjs');
class AdmissionGate{
 #state='NEW';#active=0;#waiters=[];#stopping=null;#drain;
 constructor({drain}={}){if(typeof drain!=='function')throw Error('R85_DRAIN_REQUIRED');this.#drain=drain}
 open(){if(this.#state!=='NEW')throw Error('R85_ADMISSION_CLOSED');this.#state='OPEN'}
 snapshot(){return Object.freeze({state:this.#state,activeRequests:this.#active})}
 async run(operation){
  if(this.#state!=='OPEN')throw Error('R85_ADMISSION_CLOSED');if(typeof operation!=='function')throw Error('R85_OPERATION_REQUIRED');this.#active++;
  try{return await operation()}finally{this.#active--;if(this.#active===0)for(const done of this.#waiters.splice(0))done()}
 }
 quiesce(){
  if(this.#stopping)return this.#stopping;this.#state='DRAINING';
  this.#stopping=(async()=>{try{if(this.#active)await new Promise(resolve=>this.#waiters.push(resolve));await this.#drain();this.#state='QUIESCED';return this.snapshot()}catch{this.#state='FAULT';throw Error('R85_DRAIN_FAILED')}})();return this.#stopping;
 }
 wrap(handler){if(typeof handler!=='function')throw Error('R85_HANDLER_REQUIRED');return async(req,res)=>{try{await this.run(()=>handler(req,res))}catch(error){if(res.headersSent){res.destroy();return}res.writeHead(error.message==='R85_ADMISSION_CLOSED'?503:500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close'});res.end(JSON.stringify({error:error.message==='R85_ADMISSION_CLOSED'?'R85_MAINTENANCE':'R85_REQUEST_FAILED'}))}}}
}
function verifiedService(service){const store=service?.storage?.store;if(!(store instanceof NativeStore)||store.attestationVerified!==true||store.state!=='READY'||service.storage.ownsStore!==true||!(service.pending instanceof Map))throw Error('R85_VERIFIED_SERVICE_REQUIRED');return store}
async function drainVerifiedService(service){
 const store=verifiedService(service);let bad=false;
 try{const results=await Promise.allSettled([...service.pending.values()]);bad=results.some(r=>r.status==='rejected')||service.pending.size!==0||service.storageFault===true||service.storage.uncertain===true||store.uncertain===true||store.state!=='READY'}finally{await service.close()}
 const executor=store.executor;if(bad||store.state!=='CLOSED'||executor.accepting!==false||executor.active!==false||executor.queue.length!==0)throw Error('R85_SERVICE_DRAIN_UNCONFIRMED');return {serviceClosed:true,pendingTasks:0,executorIdle:true};
}
function createManagedHandler({service,auth,allowedOrigins=[],serializeRequests=false}={}){
 verifiedService(service);if(typeof serializeRequests!=='boolean')throw Error('R85_ADMISSION_CONFIGURATION');
 const {createHandler}=require('../r7/http.cjs'),gate=new AdmissionGate({drain:()=>drainVerifiedService(service)}),handle=createHandler({service,auth,allowedOrigins});let tail=Promise.resolve();
 const sequential=async(req,res)=>{
  const previous=tail;let release;tail=new Promise(resolve=>{release=resolve});
  try{await previous;await handle(req,res);await Promise.allSettled([...service.pending.values()]);}finally{release();}
 };
 const handler=gate.wrap(serializeRequests?sequential:handle);gate.open();return {handler,gate};
}
module.exports={AdmissionGate,drainVerifiedService,createManagedHandler};
