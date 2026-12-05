'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
// This module verifies a server configured issuer. No account/login endpoint is invented.
function verify(header,{key,issuer,audience,now=()=>Math.floor(Date.now()/1000)}={}){
 if(!Buffer.isBuffer(key)||key.length<32||!issuer||!audience||typeof header!=='string'||header.length>4096||!header.startsWith('Bearer '))throw Error('AUTH_REQUIRED');
 const parts=header.slice(7).split('.');if(parts.length!==3||parts.some(x=>!x||!/^[A-Za-z0-9_-]+$/.test(x)))throw Error('AUTH_INVALID');
 const expected=createHmac('sha256',key).update(parts[0]+'.'+parts[1]).digest(),actual=Buffer.from(parts[2],'base64url');if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw Error('AUTH_INVALID');
 let h,p;try{h=JSON.parse(Buffer.from(parts[0],'base64url'));p=JSON.parse(Buffer.from(parts[1],'base64url'))}catch{throw Error('AUTH_INVALID')}
 if(h.alg!=='HS256'||h.typ!=='JWT'||Object.keys(h).some(k=>!['alg','typ'].includes(k))||p.iss!==issuer||p.aud!==audience||!Number.isSafeInteger(p.exp)||p.exp<=now()||p.nbf!==undefined&&(!Number.isSafeInteger(p.nbf)||p.nbf>now())||!['sub','tenant'].every(k=>typeof p[k]==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(p[k])))throw Error('AUTH_INVALID');
 return Object.freeze({subject:p.sub,tenantId:p.tenant});
}
// Explicit synthetic token helper; no issuance route and no embedded production secret.
function signTestToken(claims,key){const data=b64({alg:'HS256',typ:'JWT'})+'.'+b64(claims);return data+'.'+createHmac('sha256',key).update(data).digest('base64url')}
module.exports={verify,signTestToken};
