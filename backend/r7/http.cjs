'use strict';
const http=require('node:http'),Auth=require('./auth.cjs');
function createHandler({service,auth,allowedOrigins=[]}={}){
 if(!service)throw Error('SERVICE_REQUIRED');
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const origin=req.headers.origin;if(origin&&!allowedOrigins.includes(origin)){res.writeHead(403);res.end('{"error":"ORIGIN_DENIED"}');return}
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')}
  if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.writeHead(204);res.end();return}
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
  try{
   const principal=Auth.verify(req.headers.authorization,auth);const url=new URL(req.url,'http://127.0.0.1');if(url.search)throw Error('ROUTE_NOT_FOUND');
   let value;if(req.method==='POST'){
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw Error('JSON_REQUIRED');
    let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>8000000)throw Error('BODY_LIMIT');chunks.push(chunk)}
    try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw Error('JSON_INVALID')}
   }
   // Proposed local R7 routes, not claimed to exist on the deployed service.
   if(req.method==='POST'&&url.pathname==='/api/r7/quotes')return json(200,await service.quote(principal,value));
   if(req.method==='POST'&&url.pathname==='/api/r7/jobs')return json(202,await service.submit(principal,value));
   const m=url.pathname.match(/^\/api\/r7\/jobs\/([a-f0-9-]{36})(\/reconcile)?$/);
   if(m&&req.method==='GET'&&!m[2])return json(200,await service.status(principal,m[1]));
   if(m&&req.method==='POST'&&m[2])return json(200,await service.reconcile(principal,m[1]));
   if(req.method==='GET'&&url.pathname==='/api/r7/budget')return json(200,await service.budget(principal));
   throw Error('ROUTE_NOT_FOUND');
  }catch(e){const code=String(e.message||'REQUEST_REJECTED');const safe=/^[A-Z0-9_]+$/.test(code)?code:'REQUEST_REJECTED';json(safe.startsWith('AUTH')?401:safe==='NOT_FOUND'||safe==='ROUTE_NOT_FOUND'?404:safe==='BODY_LIMIT'?413:400,{error:safe})}
 };
}
function createLocalServer(options){const server=http.createServer(createHandler(options));server.requestTimeout=15000;server.headersTimeout=10000;return server}
module.exports={createHandler,createLocalServer};
