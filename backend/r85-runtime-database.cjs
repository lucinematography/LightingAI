'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
// Prepared external-route repair. Requires separate network approval before release.
function prepareRuntimeDatabase(db){
 if(db.route!=='external-verified'||db.sslmode!=='verify-full'||
    db.host!=='dpg-db94m0g473hc73b0t92g-a.frankfurt-postgres.render.com'||
    db.database!=='lightingai_r85_mock'||db.user!=='lightingai_r85_runtime'||
    db.passfile!=='/etc/secrets/r85-pgpass'||!db.sslrootcert)throw Error('R85_EXTERNAL_DATABASE_CONFIG_REQUIRED');
 let dir,file,buffer,closed=false;
 const close=()=>{
  if(closed)return;closed=true;
  if(file)try{fs.unlinkSync(file)}catch{}
  if(dir)try{fs.rmdirSync(dir)}catch{}
 };
 try{
  const source=fs.statSync(db.passfile);
  if(!source.isFile()||source.size<1||source.size>16384)throw Error('SOURCE_INVALID');
  buffer=fs.readFileSync(db.passfile);
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'lightingai-r85-'));
  fs.chmodSync(dir,0o700);
  file=path.join(dir,'pgpass');
  fs.writeFileSync(file,buffer,{mode:0o600,flag:'wx'});
  const stored=fs.statSync(file);
  if(!stored.isFile()||(stored.mode&0o077)!==0)throw Error('PRIVATE_MODE_REQUIRED');
  const {internalHost,...external}=db;
  return {db:{...external,passfile:file},close};
 }catch{close();throw Error('R85_RUNTIME_PASSFILE_FAILED')}
 finally{buffer?.fill(0)}
}
module.exports={prepareRuntimeDatabase};

