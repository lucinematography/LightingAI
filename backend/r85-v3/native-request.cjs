'use strict';
// Local wire-format preparation only. No executor, credentials or cloud connection.
const {createHash}=require('node:crypto'),{validateMetadata}=require('./compact-state.cjs'),{verifyBlob}=require('./blobs.cjs');
function buildAtomicCommit({epoch,expectedVersion,metadata,newBlobs}){
 if(typeof epoch!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(epoch)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=Number.MAX_SAFE_INTEGER||!Array.isArray(newBlobs))throw Error('NATIVE_REQUEST_SCOPE');
 validateMetadata(metadata);const metadataText=JSON.stringify(metadata),metadataDigest=createHash('sha256').update(metadataText).digest('hex');
 if(Buffer.byteLength(metadataText)>32000000)throw Error('NATIVE_REQUEST_LIMIT');
 const blobs=newBlobs.map(blob=>({ref:structuredClone(blob.ref),dataBase64:verifyBlob(blob.ref,blob.bytes).toString('base64')}));
 const wire=JSON.stringify({protocol:1,epoch,expectedVersion,metadataText,metadataDigest,newBlobs:blobs});if(Buffer.byteLength(wire)>36000000)throw Error('NATIVE_REQUEST_LIMIT');
 const bound=Buffer.from(wire).toString('base64');
 const sql=`\\set ON_ERROR_STOP on
/* R83_CAS */ /* R85_V3_ATOMIC_COMMIT_DRAFT */
BEGIN;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SET LOCAL synchronous_commit=on;
SELECT lightingai_r85_v3.commit_request(convert_from(decode($1::text,'base64'),'UTF8')::jsonb)
\\bind '${bound}'
\\g
COMMIT;`;
 if(sql.length>50000000)throw Error('NATIVE_REQUEST_LIMIT');
 return {sql,metadataDigest,wireBytes:Buffer.byteLength(wire),newBlobBytes:newBlobs.reduce((sum,b)=>sum+b.bytes.length,0),schemaSqlIncluded:false,executed:false};
}
function checkEpoch(epoch){if(typeof epoch!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(epoch))throw Error('NATIVE_READ_SCOPE')}
function checkRef(ref){if(!ref||Object.keys(ref).sort().join(',')!=='byteLength,kind,sha256'||!['normalized-json','png'].includes(ref.kind)||!/^[a-f0-9]{64}$/.test(ref.sha256)||!Number.isSafeInteger(ref.byteLength)||ref.byteLength<1||ref.byteLength>32000000)throw Error('NATIVE_READ_REFERENCE')}
function buildRead(kind,request){
 checkEpoch(request.epoch);if(kind==='blob')checkRef(request.ref);
 const bound=Buffer.from(JSON.stringify({protocol:1,epoch:request.epoch,...(kind==='blob'?{ref:request.ref}:{})})).toString('base64');
 return {sql:`\\set ON_ERROR_STOP on
/* R83_READ */ /* R85_V3_READ_DRAFT */
BEGIN READ ONLY;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SELECT lightingai_r85_v3.read_${kind}(convert_from(decode($1::text,'base64'),'UTF8')::jsonb)
\\bind '${bound}'
\\g
COMMIT;`,schemaSqlIncluded:false,executed:false};
}
const buildMetadataRead=request=>buildRead('metadata',request),buildBlobRead=request=>buildRead('blob',request);
function readResponse(raw,epoch,limit){
 checkEpoch(epoch);if(typeof raw!=='string'||Buffer.byteLength(raw)>limit)throw Error('NATIVE_READ_RESPONSE');
 let value;try{value=JSON.parse(raw)}catch{throw Error('NATIVE_READ_RESPONSE')}
 if(!value||Array.isArray(value)||value.protocol!==1||value.epoch!==epoch)throw Error('NATIVE_READ_RESPONSE');return value;
}
function parseMetadataRead(raw,{epoch}){
 // JSON escaping can expand the 32MB TEXT payload up to sixfold.
 const value=readResponse(raw,epoch,192001000);
 if(typeof value.metadataText!=='string'||Buffer.byteLength(value.metadataText)>32000000||!Number.isSafeInteger(value.version)||value.version<0||typeof value.metadataDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.metadataDigest)||createHash('sha256').update(value.metadataText).digest('hex')!==value.metadataDigest)throw Error('NATIVE_METADATA_RESPONSE');
 let metadata;try{metadata=JSON.parse(value.metadataText);validateMetadata(metadata)}catch{throw Error('NATIVE_METADATA_RESPONSE')}
 return {version:value.version,metadata};
}
function parseBlobRead(raw,{epoch,ref}){
 checkRef(ref);const value=readResponse(raw,epoch,43001000);checkRef(value.ref);
 if(value.ref.kind!==ref.kind||value.ref.sha256!==ref.sha256||value.ref.byteLength!==ref.byteLength||typeof value.dataBase64!=='string'||value.dataBase64.length!==4*Math.ceil(ref.byteLength/3)||!/^[A-Za-z0-9+/]*={0,2}$/.test(value.dataBase64))throw Error('NATIVE_BLOB_RESPONSE');
 const bytes=Buffer.from(value.dataBase64,'base64');if(bytes.toString('base64')!==value.dataBase64)throw Error('NATIVE_BLOB_RESPONSE');return verifyBlob(ref,bytes);
}
module.exports={buildAtomicCommit,buildMetadataRead,buildBlobRead,parseMetadataRead,parseBlobRead};
