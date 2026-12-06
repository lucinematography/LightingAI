'use strict';
const {createHash}=require('node:crypto');
const sha=v=>createHash('sha256').update(v).digest('hex'),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const signatures=['_uint(jsonb,numeric)','_ref(jsonb,text)','_validate_metadata(jsonb)','commit_request(jsonb)','_read_context(jsonb)','read_metadata(jsonb)','read_blob(jsonb)'].sort();
const definers=new Set(['commit_request(jsonb)','read_metadata(jsonb)','read_blob(jsonb)']);
const codeQuery=`/* R83_READ */ /* R85_FUNCTION_CODE */
BEGIN READ ONLY;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT json_build_object('database',current_database(),'collectorUser',current_user,'postgresMajor',current_setting('server_version_num')::integer/10000,
 'functions',(SELECT json_agg(json_build_object('identity',p.proname||'('||replace(oidvectortypes(p.proargtypes),', ', ',')||')',
 'owner',pg_get_userbyid(p.proowner),'definer',p.prosecdef,
 'definitionSha256',encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')) ORDER BY p.proname,p.proargtypes::text)
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='lightingai_r85_v3'));
COMMIT;`;
function prepareCodePin({sourceHashes,observed}){
 if(!sourceHashes||Object.keys(sourceHashes).sort().join(',')!=='commit.sql,read.sql,schema.sql,validation.sql'||!Object.values(sourceHashes).every(hex)||!observed||observed.database!=='lightingai_r85_mock'||observed.postgresMajor!==18||!Array.isArray(observed.functions)||observed.functions.length!==7)throw Error('FUNCTION_CODE_SCOPE');
 const functions=observed.functions.map(f=>{if(!f||!signatures.includes(f.identity)||f.owner!=='lightingai_r85_owner'||f.definer!==definers.has(f.identity)||!hex(f.definitionSha256))throw Error('FUNCTION_CODE_RECORD');return {identity:f.identity,owner:f.owner,definer:f.definer,definitionSha256:f.definitionSha256}}).sort((a,b)=>a.identity<b.identity?-1:a.identity>b.identity?1:0);
 if(functions.map(f=>f.identity).join('|')!==signatures.join('|'))throw Error('FUNCTION_CODE_SET');
 const pin={format:'lightingai-r85-function-code/1',database:'lightingai_r85_mock',postgresMajor:18,ownerRole:'lightingai_r85_owner',sourceHashes:Object.fromEntries(Object.entries(sourceHashes).sort(([a],[b])=>a<b?-1:a>b?1:0)),functions};return {...pin,pinDigest:sha(JSON.stringify(pin))};
}
function verifyInstalledCode(pin,observed,{approvedPinDigest}={}){
 if(!pin||pin.format!=='lightingai-r85-function-code/1'||pin.ownerRole!=='lightingai_r85_owner'||!hex(approvedPinDigest)||approvedPinDigest!==pin.pinDigest)throw Error('FUNCTION_CODE_PIN_REQUIRED');
 const expected=prepareCodePin({sourceHashes:pin.sourceHashes,observed:pin});if(expected.pinDigest!==pin.pinDigest)throw Error('FUNCTION_CODE_PIN_CHANGED');
 const actual=prepareCodePin({sourceHashes:pin.sourceHashes,observed});if(actual.pinDigest!==approvedPinDigest)throw Error('FUNCTION_CODE_MISMATCH');return true;
}
module.exports={codeQuery,prepareCodePin,verifyInstalledCode};
