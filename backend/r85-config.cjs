'use strict';
function readConfig(env){
 if((env.LIGHTINGAI_R85_MODE||'MOCK')!=='MOCK')throw Error('R85_MOCK_ONLY');
 if(env.RENDER_SERVICE_ID!=='srv-dajul06k1f9s739gcp90')throw Error('R85_TARGET_SERVICE_MISMATCH');
 const required=['LIGHTINGAI_R85_JWT_SECRET','LIGHTINGAI_R85_DB_HOST','LIGHTINGAI_R85_DB_NAME','LIGHTINGAI_R85_DB_USER','LIGHTINGAI_R85_DB_PASSFILE'];
 for(const name of required)if(typeof env[name]!=='string'||!env[name]||/[\r\n\x00]/.test(env[name]))throw Error('R85_CONFIGURATION_REQUIRED');
 if(env.LIGHTINGAI_R85_DB_NAME!=='lightingai_r85_mock'||env.LIGHTINGAI_R85_DB_USER!=='lightingai_r85_runtime'||!env.LIGHTINGAI_R85_DB_APPROVAL_ID)throw Error('R85_ISOLATED_DATABASE_PROOF_REQUIRED');
 if(Buffer.byteLength(env.LIGHTINGAI_R85_JWT_SECRET)<32)throw Error('R85_AUTH_SECRET_TOO_SHORT');
 const port=Number(env.PORT||10000),dbPort=Number(env.LIGHTINGAI_R85_DB_PORT||5432);
 if(!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(dbPort)||dbPort<1||dbPort>65535)throw Error('R85_PORT_INVALID');
 const scenario=env.LIGHTINGAI_R85_MOCK_SCENARIO||'success';
 if(!['success','timeout','unavailable','invalid-image'].includes(scenario))throw Error('R85_SCENARIO_INVALID');
 return {port,scenario,mode:'MOCK',auth:{key:Buffer.from(env.LIGHTINGAI_R85_JWT_SECRET),issuer:'lightingai-r85-staging',audience:'lightingai-r7'},db:{binary:env.LIGHTINGAI_R85_PSQL_PATH||'psql',host:env.LIGHTINGAI_R85_DB_HOST,port:dbPort,database:env.LIGHTINGAI_R85_DB_NAME,user:env.LIGHTINGAI_R85_DB_USER,passfile:env.LIGHTINGAI_R85_DB_PASSFILE,sslmode:'verify-full',sslrootcert:env.LIGHTINGAI_R85_DB_CA||undefined,allowRemote:true,timeoutMs:15000,route:'external-verified'}};
}
function lockEgress(){
 const audit={blockedAttempts:0};
 globalThis.fetch=async()=>{audit.blockedAttempts++;throw Error('R85_HTTP_EGRESS_DISABLED')};
 for(const name of ['node:http','node:https']){const mod=require(name);for(const method of ['request','get'])mod[method]=function(){audit.blockedAttempts++;throw Error('R85_HTTP_EGRESS_DISABLED')}}
 return audit;
}

module.exports={readConfig,lockEgress};
