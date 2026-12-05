'use strict';
const {execFileSync}=require('node:child_process');
const {readConfig,prepare,lockEgress}=require('./r85-start.cjs');
function clientMajor(text){const m=/PostgreSQL\)\s+(\d+)\./.exec(text);if(!m||Number(m[1])<15||Number(m[1])>19)throw Error('R85_SUPPORTED_PSQL_REQUIRED');return Number(m[1])}
async function main(){
 if(Number(process.versions.node.split('.')[0])!==22)throw Error('R85_NODE22_REQUIRED');
 require('node:sqlite');
 const config=readConfig(process.env);if(!config.db.internalHost||!config.db.sslrootcert)throw Error('R85_PRIVATE_TLS_CONFIG_REQUIRED');
 require('node:fs').accessSync(config.db.sslrootcert);
 const toolEnv={PATH:process.env.PATH,LANG:'C'};
 const version=execFileSync(config.db.binary,['--version'],{encoding:'utf8',env:toolEnv,timeout:5000});const major=clientMajor(version);
 lockEgress();const host=await prepare(config);await host.close();
 console.log(JSON.stringify({event:'R85_BUILD_PREFLIGHT_OK',node:process.versions.node,psqlMajor:major,mode:'MOCK',storage:'postgres-cas',schemaAndLedgerReadValidated:true,privateRoute:true,tls:'verify-full',paidBlocked:true,realProviderCalls:0}));
}
if(require.main===module)main().catch(()=>{console.error('R85_BUILD_PREFLIGHT_FAILED_NO_PROVIDER_CALL');process.exitCode=1});
module.exports={clientMajor,main};
