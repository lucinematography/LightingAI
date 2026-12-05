'use strict';
// Diagnostic-only build: one read-only query, sanitized enums, never deploy.
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {readConfig,configurePrivateRoute,lockEgress}=require('./r85-start.cjs');
const {PsqlExecutor}=require('./r7/psql-executor.cjs');
function classify(result){
 if(result.status===0&&String(result.stdout||'').trim()==='1')return 'SELECT_ONE_OK';
 const text=String(result.stderr||'').slice(0,16384);
 if(/no password supplied|password is required/i.test(text))return 'PASSWORD_NOT_AVAILABLE';
 if(/password authentication failed|authentication failed/i.test(text))return 'AUTHENTICATION_REJECTED';
 if(/certificate verify failed|certificate verification failed|self.signed certificate|does not match host name|root certificate|SSL error/i.test(text))return 'TLS_VERIFICATION_FAILED';
 if(result.error||/connection refused|connection timed out|timeout expired|could not connect|could not translate host name|network is unreachable/i.test(text))return 'CONNECTION_FAILED';
 return 'UNCLASSIFIED_DATABASE_FAILURE';
}
async function probe(){
 const config=readConfig(process.env);
 if(!config.db.internalHost||!config.db.sslrootcert)throw Error('CONFIGURATION');
 lockEgress();
 const executor=new PsqlExecutor(config.db);
 await configurePrivateRoute(executor,config.db.internalHost);
 let stat;
 try{stat=fs.statSync(config.db.passfile)}catch{return {result:'PASSFILE_MISSING',passfilePresent:false}}
 try{fs.accessSync(config.db.passfile,fs.constants.R_OK)}catch{return {result:'PASSFILE_UNREADABLE',passfilePresent:true}}
 if(!stat.isFile())return {result:'PASSFILE_UNREADABLE',passfilePresent:true};
 const passfileUnsafeMode=(stat.mode&0o077)!==0;
 // Environment retains the existing TLS verification and approved private route.
 // No shell, default credential lookup, retry, installation or database write.
 const result=spawnSync(config.db.binary,['-X','--no-password','--quiet','--tuples-only','--no-align','--set=ON_ERROR_STOP=1','--file=-'],{
  env:{...executor.env,LANG:'C',LC_ALL:'C',PGOPTIONS:'-c default_transaction_read_only=on'},
  input:'SELECT 1;\n',encoding:'utf8',timeout:8000,maxBuffer:16384,
  shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']
 });
 return {result:classify(result),passfilePresent:true,passfileReadable:true,passfileUnsafeMode,queryAttempts:1};
}
async function main(){
 let outcome;
 try{outcome=await probe()}catch{outcome={result:'UNCLASSIFIED_DATABASE_FAILURE'}}
 console.log(JSON.stringify({event:'R85_READONLY_DB_PROBE',...outcome,diagnosticOnly:true,deploymentAllowed:false}));
 // Deliberate nonzero status even after SELECT_ONE_OK. Never activate a probe.
 process.exitCode=1;
}
if(require.main===module)main();
module.exports={main,probe,classify};

