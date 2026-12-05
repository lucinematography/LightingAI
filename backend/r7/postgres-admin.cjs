'use strict';
const fs=require('node:fs'),path=require('node:path');
async function apply(executor,file,options){
 if(options?.approved!==true)throw Error('POSTGRES_MIGRATION_APPROVAL_REQUIRED');
 if(!executor||typeof executor.run!=='function')throw Error('POSTGRES_EXECUTOR_REQUIRED');
 // Operator-only module. It is not called by startup, HTTP or normal storage IO.
 try{return await executor.run(fs.readFileSync(path.join(__dirname,'migrations',file),'utf8'))}catch{throw Error('POSTGRES_MIGRATION_FAILED_REVIEW_REQUIRED')}
}
const migrate=(executor,options)=>apply(executor,'001-up.sql',options);
const rollback=(executor,options)=>apply(executor,'001-down.sql',options);
module.exports={migrate,rollback};
