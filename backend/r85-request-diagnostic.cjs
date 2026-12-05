'use strict';
const {randomBytes}=require('node:crypto');
const instance=randomBytes(8).toString('hex');
function observeRequest(req,res,log=entry=>console.error(JSON.stringify(entry))){
 const probeId=req.headers?.['x-lightingai-r85-probe'];
 if(typeof probeId!=='string'||!/^[a-f0-9]{32}$/.test(probeId))return false;
 let operation;
 if(req.method==='GET'&&req.url==='/health')operation='HEALTH';
 else if(req.method==='GET'&&req.url==='/api/visual-preview')operation='METADATA';
 else if(req.method==='GET'&&req.url==='/api/r7/budget')operation='BUDGET';
 else if(req.method==='GET'&&/^\/api\/r7\/jobs\/[a-f0-9-]{36}$/.test(req.url))operation='JOB_STATUS';
 else if(req.method==='POST'&&req.url==='/api/r7/quotes')operation='QUOTE';
 else if(req.method==='POST'&&req.url==='/api/r7/jobs')operation='JOB_SUBMIT';
 else return false;
 const started=process.hrtime.bigint();let finished=false;
 const emit=(phase,httpStatus=null)=>{try{log({event:'r85_request_boundary',diagnosticVersion:1,phase,probeId,instance,operation,httpStatus,elapsedMs:Number(process.hrtime.bigint()-started)/1e6})}catch{}};
 try{
  res.setHeader('X-LightingAI-R85-Probe',probeId);
  res.setHeader('X-LightingAI-R85-Diagnostic','request-boundary/1');
  res.setHeader('X-LightingAI-R85-Instance',instance);
 }catch{return false}
 res.once('finish',()=>{finished=true;emit('FINISHED',Number.isInteger(res.statusCode)&&res.statusCode>=100&&res.statusCode<=599?res.statusCode:null)});
 res.once('close',()=>{if(!finished)emit('CLOSED_BEFORE_FINISH')});
 emit('ACCEPTED');return true;
}
module.exports={observeRequest};
