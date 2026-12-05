'use strict';
const {spawn}=require('node:child_process');

// Uses an explicitly configured, already available PostgreSQL client. No downloads,
// shell, URL credentials, ambient PG* variables, psqlrc or automatic retries.
class PsqlExecutor {
 constructor({binary,host,port=5432,database,user,passfile,sslrootcert,sslmode='verify-full',allowRemote=false,timeoutMs=15000}={}) {
  const valid=v=>typeof v==='string'&&v.length>0&&!/[\x00\r\n]/.test(v);
  if(![binary,host,database,user].every(valid)||!Number.isInteger(port)||port<1||port>65535||/[/:@\s]/.test(host)||!/^[A-Za-z0-9_.-]+$/.test(database)||!/^[A-Za-z0-9_.-]+$/.test(user)||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>30000)throw Error('POSTGRES_CONFIG');
  let normalizedHost;
  try{normalizedHost=new URL('http://'+host).hostname.toLowerCase().replace(/\.$/,'')}catch{throw Error('POSTGRES_CONFIG')}
  this.remote=!(normalizedHost==='localhost'||normalizedHost.endsWith('.localhost')||normalizedHost==='localhost.localdomain'||normalizedHost==='0.0.0.0'||normalizedHost.startsWith('127.'));
  if(this.remote&&!allowRemote)throw Error('POSTGRES_REMOTE_NOT_APPROVED');
  if(this.remote&&sslmode!=='verify-full')throw Error('POSTGRES_TLS_REQUIRED');
  if(!['verify-full','disable'].includes(sslmode)||passfile!==undefined&&!valid(passfile)||sslrootcert!==undefined&&!valid(sslrootcert))throw Error('POSTGRES_CONFIG');
  this.binary=binary;this.timeoutMs=timeoutMs;
  this.env={};
  for(const k of ['SystemRoot','WINDIR','PATH','Path','TEMP','TMP','COMSPEC','PATHEXT','LANG','LC_ALL'])if(process.env[k]!==undefined)this.env[k]=process.env[k];
  Object.assign(this.env,{PGHOST:host,PGPORT:String(port),PGDATABASE:database,PGUSER:user,PGSSLMODE:sslmode,PGCONNECT_TIMEOUT:'5',PGCLIENTENCODING:'UTF8',PGAPPNAME:'lightingai-r83'});
  // Prevent libpq from implicitly reading the user's default password/service files.
  this.env.PGPASSFILE=passfile||'lightingai-explicit-no-passfile';
  this.env.PGSERVICEFILE='lightingai-explicit-no-servicefile';
  if(sslrootcert)this.env.PGSSLROOTCERT=sslrootcert;
 }
 run(sql) {
  if(typeof sql!=='string'||sql.length>50000000)return Promise.reject(Error('POSTGRES_QUERY_LIMIT'));
  return new Promise((resolve,reject)=>{
   let child,done=false,stdout='',bytes=0;
   const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);if(error)return reject(Error('POSTGRES_EXECUTION_FAILED'));try{const lines=stdout.trim().split(/\r?\n/).filter(Boolean);if(lines.length!==1)throw Error();resolve(JSON.parse(lines[0]))}catch{reject(Error('POSTGRES_EXECUTION_FAILED'))}};
   const timer=setTimeout(()=>{child?.kill();finish(true)},this.timeoutMs);
   try{child=spawn(this.binary,['-X','--no-password','--quiet','--tuples-only','--no-align','--set=ON_ERROR_STOP=1','--file=-'],{env:this.env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']})}catch{return finish(true)}
   child.on('error',()=>finish(true));
   child.stdout.setEncoding('utf8');
   child.stdout.on('data',chunk=>{bytes+=Buffer.byteLength(chunk);if(bytes>40000000){child.kill();finish(true)}else stdout+=chunk});
   // Raw errors can contain SQL, hosts or data. Never expose them to callers/logs.
   child.stderr.on('data',()=>{});child.stdin.on('error',()=>{});
   child.on('close',code=>finish(code!==0));child.stdin.end(sql);
  });
 }
}
module.exports={PsqlExecutor};
