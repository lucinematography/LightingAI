'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
function check(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())check(file);else if(file.endsWith('.cjs')){const r=spawnSync(process.execPath,['--check',file],{stdio:'pipe',windowsHide:true});if(r.status!==0)throw Error('CANDIDATE_SYNTAX_FAILED')}}}
check(__dirname);console.log('CANDIDATE_SYNTAX_OK');
