'use strict';
const {execFileSync}=require('node:child_process');
const {readConfig,prepare,lockEgress}=require('./r85-start.cjs');
const {inspectLedgerSize}=require('./r85-ledger-size.cjs');
function clientMajor(text){const m=/PostgreSQL\)\s+(\d+)\./.exec(text);if(!m||Number(m[1])<15||Number(m[1])>19)throw Error('R85_SUPPORTED_PSQL_REQUIRED');return Number(m[1])}
let diagnosticStage='NOT_STARTED';
async function main(){
 diagnosticStage='NODE_VERSION';
 if(Number(process.versions.node.split('.')[0])!==22)throw Error('R85_NODE22_REQUIRED');
 diagnosticStage='SQLITE_MODULE';
 require('node:sqlite');
 diagnosticStage='CONFIGURATION';
 const config=readConfig(process.env);if(config.db.route!=='external-verified'||!config.db.sslrootcert)throw Error('R85_EXTERNAL_TLS_CONFIG_REQUIRED');
 diagnosticStage='CA_FILE_ACCESS';
 require('node:fs').accessSync(config.db.sslrootcert);
 const toolEnv={PATH:process.env.PATH,LANG:'C'};
 diagnosticStage='PSQL_VERSION_EXECUTION';
 const version=execFileSync(config.db.binary,['--version'],{encoding:'utf8',env:toolEnv,timeout:5000,stdio:['ignore','pipe','pipe']});
 diagnosticStage='PSQL_VERSION_COMPATIBILITY';const major=clientMajor(version);
 diagnosticStage='DATABASE_READINESS';lockEgress();const host=await prepare(config,stage=>{diagnosticStage=stage});
 let size;
 try{diagnosticStage='LEDGER_SIZE_READ';size=await inspectLedgerSize(host.service.storage.executor);diagnosticStage='HOST_CLOSE'}
 finally{await host.close()}
 console.log(JSON.stringify({event:'R85_BUILD_PREFLIGHT_OK',node:process.versions.node,psqlMajor:major,mode:'MOCK',storage:'postgres-cas',schemaAndLedgerReadValidated:true,externalVerifiedRoute:true,tls:'verify-full',paidBlocked:true,realProviderCalls:0,...size}));
}
if(require.main===module)main().catch(()=>{console.error(JSON.stringify({event:'R85_BUILD_PREFLIGHT_FAILED_NO_PROVIDER_CALL',stage:diagnosticStage}));process.exitCode=1});
module.exports={clientMajor,main};
