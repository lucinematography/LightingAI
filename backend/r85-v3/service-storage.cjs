'use strict';
// Internal reference view for the existing Service. No eager hydration of historical blobs.
const {encodeBlob,verifyBlob}=require('./blobs.cjs'),{validateMetadata,verifyNormalizedBlob}=require('./compact-state.cjs'),{inspectPNG}=require('../r7/validation/visual-render-contract.cjs');
function serviceView(metadata){
 validateMetadata(metadata);const state=structuredClone(metadata);state.schema='lightingai-financial-ledger/2';
 for(const q of Object.values(state.quotes)){q.normalized=q.normalizedRef;delete q.normalizedRef}
 for(const j of Object.values(state.jobs)){j.normalized=j.normalizedRef;delete j.normalizedRef}
 return state;
}
async function compactWrite(state){
 const metadata=structuredClone(state),blobs=new Map();metadata.schema='lightingai-financial-ledger/3';
 const add=(kind,bytes)=>{const blob=encodeBlob(kind,bytes);blobs.set(kind+':'+blob.ref.sha256,blob);return blob.ref};
 for(const q of Object.values(metadata.quotes)){
  if(q.normalized?.kind==='normalized-json')q.normalizedRef=q.normalized;
  else{const bytes=Buffer.from(JSON.stringify(q.normalized));await verifyNormalizedBlob(bytes,q.contentHash);q.normalizedRef=add('normalized-json',bytes)}
  delete q.normalized;
 }
 for(const j of Object.values(metadata.jobs)){
  j.normalizedRef=j.normalized;delete j.normalized;
  if(j.artifact?.dataUrl!==undefined){const a=j.artifact;if(!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(a.dataUrl))throw Error('COMPACT_IMAGE');const encoded=a.dataUrl.split(',')[1],bytes=Buffer.from(encoded,'base64'),info=await inspectPNG(bytes);if(bytes.toString('base64')!==encoded||info.outputSHA256!==a.sha256||info.width!==a.width||info.height!==a.height)throw Error('COMPACT_IMAGE');a.artifactBlobRef=add('png',bytes);delete a.dataUrl}
 }
 validateMetadata(metadata);return {metadata,blobs:[...blobs.values()]};
}
class ServiceStorage{
 constructor(store,{ownsStore=false}={}){if(!store||!['readMetadata','commit','readBlob'].every(k=>typeof store[k]==='function')||typeof ownsStore!=='boolean'||ownsStore&&typeof store.close!=='function')throw Error('COMPACT_STORE_REQUIRED');this.store=store;this.ownsStore=ownsStore;this.closed=false;this.uncertain=false;this.stats={metadataReads:0,commits:0,inputLoads:0,imageLoads:0,newBlobBytes:0}}
 check(){if(this.closed||this.uncertain)throw Error('LEDGER_UNAVAILABLE')}
 async read(){this.check();const {version,metadata}=await this.store.readMetadata();this.check();this.stats.metadataReads++;return {version,state:metadata===null?null:serviceView(metadata)}}
 async compareAndSwap(version,state){
  this.check();const packed=await compactWrite(state);this.check();
  try{this.stats.commits++;const committed=await this.store.commit(version,packed.metadata,packed.blobs);this.check();if(committed)this.stats.newBlobBytes+=packed.blobs.reduce((sum,b)=>sum+b.bytes.length,0);return committed}
  catch{this.uncertain=true;throw Error('STORAGE_COMMIT_UNKNOWN')}
 }
 async input(ref,contentHash){this.check();const bytes=verifyBlob(ref,await this.store.readBlob(ref));this.check();this.stats.inputLoads++;return verifyNormalizedBlob(bytes,contentHash)}
 async publicReply(value){
  this.check();if(!value.artifact)return value;
  const result=structuredClone(value),a=result.artifact,ref=a.artifactBlobRef;
  if(ref?.kind!=='png')throw Error('COMPACT_REFERENCE');const bytes=verifyBlob(ref,await this.store.readBlob(ref));this.check();const info=await inspectPNG(bytes);
  if(info.outputSHA256!==a.sha256||info.width!==a.width||info.height!==a.height)throw Error('COMPACT_IMAGE');this.stats.imageLoads++;a.dataUrl='data:image/png;base64,'+bytes.toString('base64');delete a.artifactBlobRef;return result;
 }
 async close(){this.closed=true;if(this.ownsStore)await this.store.close()}
}
module.exports={ServiceStorage};
