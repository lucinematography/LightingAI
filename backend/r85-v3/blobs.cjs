'use strict';
const {createHash}=require('node:crypto');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function encodeBlob(kind,bytes){
 if(!['normalized-json','png'].includes(kind))throw Error('BLOB_KIND');
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>32000000)throw Error('BLOB_BYTES');
 return {ref:{kind,sha256:digest(bytes),byteLength:bytes.length},bytes:Buffer.from(bytes)};
}
function verifyBlob(ref,bytes){
 if(!ref||!['normalized-json','png'].includes(ref.kind)||!/^[a-f0-9]{64}$/.test(ref.sha256)||!Number.isSafeInteger(ref.byteLength)||ref.byteLength<1||ref.byteLength>32000000)throw Error('BLOB_REFERENCE');
 if(!Buffer.isBuffer(bytes)||bytes.length!==ref.byteLength||digest(bytes)!==ref.sha256)throw Error('BLOB_INTEGRITY');
 return Buffer.from(bytes);
}
module.exports={encodeBlob,verifyBlob};
