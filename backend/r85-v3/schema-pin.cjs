'use strict';
const {createHash}=require('node:crypto'),sha=v=>createHash('sha256').update(v).digest('hex'),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const schemaQuery=`/* R83_READ */ /* R85_SCHEMA_CATALOG */
BEGIN READ ONLY;
SET LOCAL statement_timeout='10000ms';
SET LOCAL lock_timeout='3000ms';
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT jsonb_build_object('database',current_database(),'postgresMajor',current_setting('server_version_num')::integer/10000,
 'schemaOwner',(SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='lightingai_r85_v3'),
 'relations',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'persistence',c.relpersistence,
 'accessMethod',(SELECT amname FROM pg_am WHERE oid=c.relam),
 'tablespaceMode',CASE WHEN c.reltablespace=0 THEN 'database-default' ELSE 'explicit' END,
 'tablespace',(SELECT spcname FROM pg_tablespace WHERE oid=CASE WHEN c.reltablespace=0 THEN (SELECT dattablespace FROM pg_database WHERE datname=current_database()) ELSE c.reltablespace END),
 'rowSecurity',c.relrowsecurity,'forceRowSecurity',c.relforcerowsecurity,'isPartition',c.relispartition,'replicaIdentity',c.relreplident,
 'options',COALESCE(to_jsonb(c.reloptions),'[]'::jsonb),
 'inheritance',(SELECT COALESCE(jsonb_agg(edges.name ORDER BY edges.name COLLATE "C"),'[]'::jsonb) FROM
  (SELECT 'parent:'||i.inhparent::regclass::text AS name FROM pg_inherits i WHERE i.inhrelid=c.oid
   UNION ALL SELECT 'child:'||i.inhrelid::regclass::text FROM pg_inherits i WHERE i.inhparent=c.oid) edges),
 'columns',(SELECT COALESCE(jsonb_agg(jsonb_build_object('position',a.attnum,'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
  'notNull',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'storage',a.attstorage,'compression',a.attcompression,'default',pg_get_expr(d.adbin,d.adrelid),
  'collation',CASE WHEN a.attcollation=0 THEN NULL ELSE a.attcollation::regcollation::text END) ORDER BY a.attnum),'[]'::jsonb)
  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',k.conname,'type',k.contype,'definition',pg_get_constraintdef(k.oid,true),
  'validated',k.convalidated,'deferrable',k.condeferrable,'deferred',k.condeferred) ORDER BY k.conname COLLATE "C"),'[]'::jsonb) FROM pg_constraint k WHERE k.conrelid=c.oid),
 'indexes',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',ic.relname,'definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid,'ready',i.indisready,'unique',i.indisunique,'primary',i.indisprimary,
  'accessMethod',(SELECT amname FROM pg_am WHERE oid=ic.relam),'tablespaceMode',CASE WHEN ic.reltablespace=0 THEN 'database-default' ELSE 'explicit' END,
  'tablespace',(SELECT spcname FROM pg_tablespace WHERE oid=CASE WHEN ic.reltablespace=0 THEN (SELECT dattablespace FROM pg_database WHERE datname=current_database()) ELSE ic.reltablespace END)) ORDER BY ic.relname COLLATE "C"),'[]'::jsonb)
  FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid WHERE i.indrelid=c.oid),
 'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',t.tgname,'internal',t.tgisinternal,'enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname COLLATE "C"),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid),
 'policies',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname COLLATE "C"),'[]'::jsonb) FROM pg_policy p WHERE p.polrelid=c.oid),
 'rules',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',r.rulename,'definition',pg_get_ruledef(r.oid,true)) ORDER BY r.rulename COLLATE "C"),'[]'::jsonb) FROM pg_rewrite r WHERE r.ev_class=c.oid)
 ) ORDER BY c.relname COLLATE "C") FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='lightingai_r85_v3' AND c.relkind NOT IN ('i','I')));
COMMIT;`;
const named=(a,b)=>a.name<b.name?-1:a.name>b.name?1:0;
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v))return v;throw Error('SCHEMA_PIN_VALUE')}
function prepareSchemaPin({sourceHashes,observed}){
 if(!sourceHashes||Object.keys(sourceHashes).sort().join(',')!=='commit.sql,read.sql,schema.sql,validation.sql'||!Object.values(sourceHashes).every(hex)||!observed||observed.database!=='lightingai_r85_mock'||observed.postgresMajor!==18||observed.schemaOwner!=='lightingai_r85_owner'||!Array.isArray(observed.relations)||observed.relations.length!==4)throw Error('SCHEMA_PIN_SCOPE');
 const relations=structuredClone(observed.relations).sort(named);if(relations.map(r=>r.name).join(',')!=='blobs,control,ledger,protected_unknown')throw Error('SCHEMA_PIN_RELATIONS');
 for(const r of relations){
  if(r.owner!=='lightingai_r85_owner'||r.kind!=='r'||r.persistence!=='p'||r.accessMethod!=='heap'||r.tablespace!=='pg_default'||r.tablespaceMode!=='database-default'||r.rowSecurity!==false||r.forceRowSecurity!==false||r.isPartition!==false||r.replicaIdentity!=='d'||!Array.isArray(r.columns)||!r.columns.length||!Array.isArray(r.constraints)||!r.constraints.some(k=>k.type==='p')||!Array.isArray(r.indexes)||!Array.isArray(r.options)||!r.options.every(v=>typeof v==='string'))throw Error('SCHEMA_PIN_TABLE');
  for(const key of ['triggers','policies','rules','inheritance'])if(!Array.isArray(r[key])||r[key].length)throw Error('SCHEMA_PIN_UNEXPECTED_OBJECT');
  const positions=new Set(),names=new Set();for(const c of r.columns){if(!Number.isSafeInteger(c.position)||c.position<1||positions.has(c.position)||typeof c.name!=='string'||!c.name||names.has(c.name)||typeof c.type!=='string'||typeof c.notNull!=='boolean'||typeof c.identity!=='string'||typeof c.generated!=='string'||typeof c.storage!=='string'||typeof c.compression!=='string'||!(c.default===null||typeof c.default==='string')||!(c.collation===null||typeof c.collation==='string'))throw Error('SCHEMA_PIN_COLUMN');positions.add(c.position);names.add(c.name)}
  for(const k of r.constraints)if(typeof k.name!=='string'||typeof k.type!=='string'||typeof k.definition!=='string'||k.validated!==true||typeof k.deferrable!=='boolean'||typeof k.deferred!=='boolean')throw Error('SCHEMA_PIN_CONSTRAINT');
  for(const i of r.indexes)if(typeof i.name!=='string'||typeof i.definition!=='string'||i.valid!==true||i.ready!==true||i.accessMethod!=='btree'||i.tablespace!=='pg_default'||i.tablespaceMode!=='database-default'||typeof i.unique!=='boolean'||typeof i.primary!=='boolean')throw Error('SCHEMA_PIN_INDEX');
  r.columns.sort((a,b)=>a.position-b.position);r.constraints.sort(named);r.indexes.sort(named);r.options.sort();
 }
 const pin=canonical({format:'lightingai-r85-schema/1',database:observed.database,postgresMajor:18,schemaOwner:observed.schemaOwner,sourceHashes,relations});return {...pin,pinDigest:sha(JSON.stringify(pin))};
}
function verifyInstalledSchema(pin,observed,{approvedSchemaPinDigest}={}){
 if(!pin||pin.format!=='lightingai-r85-schema/1'||!hex(approvedSchemaPinDigest)||pin.pinDigest!==approvedSchemaPinDigest)throw Error('SCHEMA_PIN_REQUIRED');
 const expected=prepareSchemaPin({sourceHashes:pin.sourceHashes,observed:pin});if(expected.pinDigest!==pin.pinDigest)throw Error('SCHEMA_PIN_CHANGED');
 const actual=prepareSchemaPin({sourceHashes:pin.sourceHashes,observed});if(actual.pinDigest!==approvedSchemaPinDigest)throw Error('SCHEMA_PIN_MISMATCH');return true;
}
const schemaSelect=schemaQuery.slice(schemaQuery.indexOf("SELECT jsonb_build_object('database'"),schemaQuery.lastIndexOf('\nCOMMIT;')).trim().replace(/;$/,'');
module.exports={schemaQuery,schemaSelect,prepareSchemaPin,verifyInstalledSchema};
