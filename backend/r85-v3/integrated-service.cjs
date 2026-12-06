'use strict';
const {Service}=require('../r7/service.cjs'),{Simulator}=require('../r7/simulator.cjs'),{ServiceStorage}=require('./service-storage.cjs');
// Offline integration only: retain original financial operations and add targeted materialization.
class CompactService extends Service{
 constructor({store,ownsStore=false,provider=new Simulator(),mode='MOCK',budgetMicro=50,globalBudgetMicro=500,now=Date.now}={}){
  if(mode!=='MOCK')throw Error('R85_MOCK_ONLY');
  super({storage:new ServiceStorage(store,{ownsStore}),provider,mode:'MOCK',globalPaidBlocked:true,budgetMicro,globalBudgetMicro,maximumRequestMicro:25,now});
 }
 async status(principal,id){return this.storage.publicReply(await super.status(principal,id))}
 async quote(principal,input){return this.storage.publicReply(await super.quote(principal,input))}
 async reconcile(principal,id){return this.storage.publicReply(await super.reconcile(principal,id))}
 async perform(job){
  let normalized;
  try{normalized=await this.storage.input(job.normalized,job.contentHash)}
  catch{
   try{await this.update(state=>{const current=state.jobs[job.id];if(current?.state==='RUNNING'){current.state='UNKNOWN';current.billingStatus='UNKNOWN';current.error='PROVIDER_OUTCOME_UNCONFIRMED';state.events.push({kind:'UNKNOWN_HOLD_RETAINED',id:job.id,time:this.now()})}})}catch{this.storageFault=true}
   return;
  }
  return super.perform({...job,normalized});
 }
}
module.exports={CompactService};
