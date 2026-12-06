'use strict';
const {Service}=require('../r7/service.cjs'),{inspectPNG}=require('../r7/validation/visual-render-contract.cjs'),{encodeBlob,verifyBlob}=require('./blobs.cjs');
const financial=Object.assign(Object.create(Service.prototype),{mode:'MOCK',currency:'TEST'});
async function verifyNormalizedBlob(bytes,expectedHash){
 try{
  const input=JSON.parse(bytes.toString('utf8')),{binding,contentHash,...raw}=input,recomputed=await require('../r7/provider.cjs').normalize(raw);
  if(contentHash!==recomputed.contentHash||expectedHash!==undefined&&contentHash!==expectedHash||!require('node:util').isDeepStrictEqual(binding,recomputed.binding))throw Error();return recomputed;
 }catch{throw Error('COMPACT_INPUT_BINDING')}
}
function reference(ref,kind){if(!ref||ref.kind!==kind||typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256)||!Number.isSafeInteger(ref.byteLength)||ref.byteLength<1||ref.byteLength>32000000)throw Error('COMPACT_REFERENCE')}
const same=(a,b)=>a.kind===b.kind&&a.sha256===b.sha256&&a.byteLength===b.byteLength;
function validateMetadata(metadata){
 if(!metadata||metadata.schema!=='lightingai-financial-ledger/3')throw Error('COMPACT_SCHEMA');
 financial.validate({...metadata,schema:'lightingai-financial-ledger/2'});
 for(const q of Object.values(metadata.quotes)){reference(q.normalizedRef,'normalized-json');if(q.normalized!==undefined)throw Error('COMPACT_INLINE_DATA')}
 for(const j of Object.values(metadata.jobs)){
  reference(j.normalizedRef,'normalized-json');if(j.normalized!==undefined||!same(j.normalizedRef,metadata.quotes[j.quoteId].normalizedRef))throw Error('COMPACT_REFERENCE');
  if(j.state==='SUCCEEDED'&&!j.artifact)throw Error('COMPACT_REFERENCE');
  if(j.artifact){const a=j.artifact;reference(a.artifactBlobRef,'png');if(a.dataUrl!==undefined||a.sha256!==a.artifactBlobRef.sha256||a.contentHash!==j.contentHash||a.jobId!==j.id||a.quoteId!==j.quoteId||a.requestId!==j.requestId||a.mime!=='image/png')throw Error('COMPACT_REFERENCE')}
 }
 return metadata;
}
async function packLegacyState(state){
 financial.validate(state);const metadata=structuredClone(state),objects=new Map();metadata.schema='lightingai-financial-ledger/3';
 const add=(kind,bytes)=>{const b=encodeBlob(kind,bytes);objects.set(kind+':'+b.ref.sha256,b);return b.ref};
 for(const q of Object.values(metadata.quotes)){
  if(!q.normalized||q.normalized.contentHash!==q.contentHash)throw Error('COMPACT_INPUT_BINDING');const bytes=Buffer.from(JSON.stringify(q.normalized));await verifyNormalizedBlob(bytes,q.contentHash);q.normalizedRef=add('normalized-json',bytes);delete q.normalized;
 }
 for(const j of Object.values(metadata.jobs)){
  const ref=add('normalized-json',Buffer.from(JSON.stringify(j.normalized)));if(!same(ref,metadata.quotes[j.quoteId].normalizedRef))throw Error('COMPACT_INPUT_BINDING');j.normalizedRef=ref;delete j.normalized;
  if(j.artifact){const a=j.artifact;if(!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(a.dataUrl||''))throw Error('COMPACT_IMAGE');const bytes=Buffer.from(a.dataUrl.split(',')[1],'base64'),info=await inspectPNG(bytes);if(info.outputSHA256!==a.sha256||info.width!==a.width||info.height!==a.height)throw Error('COMPACT_IMAGE');a.artifactBlobRef=add('png',bytes);delete a.dataUrl}
 }
 validateMetadata(metadata);return {metadata,blobs:[...objects.values()]};
}
function authorized(metadata,principal,jobId){validateMetadata(metadata);const owner=financial.owner(principal),job=metadata.jobs[jobId];if(!job||job.owner!==owner)throw Error('NOT_FOUND');return job}
async function materializeInput(metadata,principal,jobId,readBlob){
 const job=authorized(metadata,principal,jobId),bytes=verifyBlob(job.normalizedRef,await readBlob(job.normalizedRef));return verifyNormalizedBlob(bytes,job.contentHash);
}
async function materializeJob(metadata,principal,jobId,readBlob){
 const job=structuredClone(authorized(metadata,principal,jobId));
 if(job.artifact){const a=job.artifact,bytes=verifyBlob(a.artifactBlobRef,await readBlob(a.artifactBlobRef)),info=await inspectPNG(bytes);if(info.outputSHA256!==a.sha256||info.width!==a.width||info.height!==a.height)throw Error('COMPACT_IMAGE');a.dataUrl='data:image/png;base64,'+bytes.toString('base64');delete a.artifactBlobRef}
 return financial.publicJob(job);
}
module.exports={packLegacyState,validateMetadata,materializeJob,materializeInput,verifyNormalizedBlob};
