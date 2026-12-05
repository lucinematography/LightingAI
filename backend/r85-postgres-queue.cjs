'use strict';
const {performance}=require('node:perf_hooks');
const operation=sql=>sql.includes('/* R83_CAS */')?'CAS':sql.includes('/* R83_READ */')?'READ':'OTHER';
// R85 admission guard only: one active call, two waiting, no SQL retry.
class BoundedPostgresExecutor {
 constructor(executor,{maxQueued=2,waitTimeoutMs=2000,onDiagnostic=null,prioritizeWrites=false}={}){
  if(!executor||typeof executor.run!=='function'||!Number.isInteger(maxQueued)||maxQueued<0||maxQueued>2||!Number.isInteger(waitTimeoutMs)||waitTimeoutMs<1||waitTimeoutMs>5000||typeof prioritizeWrites!=='boolean')throw Error('POSTGRES_QUEUE_CONFIG');
  this.executor=executor;this.maxQueued=maxQueued;this.waitTimeoutMs=waitTimeoutMs;
  this.onDiagnostic=typeof onDiagnostic==='function'?onDiagnostic:null;
  this.prioritizeWrites=prioritizeWrites;
  this.active=false;this.accepting=true;this.queue=[];this.waiters=[];
 }
 get remote(){return this.executor.remote}
 run(sql){
  if(typeof sql!=='string'||sql.length>50000000)return Promise.reject(Error('POSTGRES_QUERY_LIMIT'));
  if(!this.accepting)return Promise.reject(Error(this.stopReason||'POSTGRES_EXECUTOR_DRAINING'));
  const kind=operation(sql);let displaced=null;
  if(this.active&&this.queue.length>=this.maxQueued){
   if(this.prioritizeWrites&&kind==='CAS')displaced=this.queue.findLast(item=>item.kind==='READ');
   if(!displaced){this.report(sql,'QUEUE_FULL');return Promise.reject(Error('POSTGRES_QUEUE_FULL'))}
  }
  return new Promise((resolve,reject)=>{
   const item={sql,kind,resolve,reject,state:'queued',deadline:performance.now()+this.waitTimeoutMs,timer:null};
   if(!this.active){this.start(item);return}
   if(displaced){this.queue.splice(this.queue.indexOf(displaced),1);displaced.state='preempted';clearTimeout(displaced.timer)}
   let index=this.queue.length;
   if(this.prioritizeWrites&&kind==='CAS')while(index>0&&this.queue[index-1].kind==='READ')index--;
   this.queue.splice(index,0,item);
   item.timer=setTimeout(()=>this.expire(item),this.waitTimeoutMs);
   // Reserve the replacement slot before diagnostics or rejecting the reader.
   if(displaced){this.report(displaced.sql,'QUEUE_READ_PREEMPTED');displaced.sql=null;displaced.reject(Error('POSTGRES_QUEUE_READ_PREEMPTED'))}
  });
 }
 report(sql,category){try{this.onDiagnostic?.(Object.freeze({category,operation:operation(sql)}))}catch{}}
 expire(item){
  if(item.state!=='queued')return;
  item.state='expired';const at=this.queue.indexOf(item);if(at>=0)this.queue.splice(at,1);
  clearTimeout(item.timer);this.report(item.sql,'QUEUE_WAIT_LIMIT');item.sql=null;item.reject(Error('POSTGRES_QUEUE_WAIT_LIMIT'));this.notifyDrained();
 }
 start(item){
  item.state='active';clearTimeout(item.timer);this.active=true;
  const sql=item.sql;item.sql=null;
  Promise.resolve().then(()=>this.executor.run(sql)).then(item.resolve,error=>{this.stop('POSTGRES_EXECUTOR_UNCERTAIN');item.reject(error)}).then(()=>this.executor.drain?.()).then(()=>{
   this.active=false;
   while(this.queue.length){const next=this.queue[0];if(performance.now()>=next.deadline){this.expire(next);continue}this.queue.shift();this.start(next);break}
   this.notifyDrained();
  },()=>{
   // Unknown child lifetime: close admission instead of starting another client.
   this.stop('POSTGRES_EXECUTOR_DRAIN_FAILED');
  });
 }
 stop(reason){this.accepting=false;this.stopReason??=reason;for(const waiting of this.queue.splice(0)){waiting.state='expired';clearTimeout(waiting.timer);waiting.sql=null;waiting.reject(Error(this.stopReason))}}
 notifyDrained(){if(!this.active&&this.queue.length===0)for(const done of this.waiters.splice(0))done()}
 drain(){this.accepting=false;if(!this.active&&this.queue.length===0)return Promise.resolve();return new Promise(resolve=>this.waiters.push(resolve))}
}
module.exports={BoundedPostgresExecutor};
