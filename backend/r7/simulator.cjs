'use strict';const zlib=require('node:zlib');
function crc(b){let c=0xffffffff;for(const v of b){c^=v;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1}return(c^0xffffffff)>>>0}
function chunk(t,b){const name=Buffer.from(t),len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(b.length);sum.writeUInt32BE(crc(Buffer.concat([name,b])));return Buffer.concat([len,name,b,sum])}
function png(w,h,seed){const raw=Buffer.alloc((w*3+1)*h),s=Buffer.from(seed);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*(w*3+1)+1+x*3;raw[p]=(x+s[0])%256;raw[p+1]=(y+s[1])%256;raw[p+2]=s[(x+y)%s.length]}const ih=Buffer.alloc(13);ih.writeUInt32BE(w);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=2;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('tEXt',Buffer.from('Comment\0SYNTHETIC SIMULATOR - NOT AI GENERATED')),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])}
class Simulator{
 constructor({scenario='success'}={}){this.mode='synthetic-mock';this.scenario=scenario;this.calls=0;this.realCalls=0}
 async generate(n){this.calls++;if(['timeout','unavailable'].includes(this.scenario))throw Error('SIMULATED_'+this.scenario.toUpperCase());return {bytes:this.scenario==='invalid-image'?Buffer.from('invalid'):png(n.output.width,n.output.height,n.contentHash),synthetic:true,providerRequestId:'sim-'+n.contentHash.slice(0,24),usage:{synthetic:true},actualCostMicroUsd:null}}
}
module.exports={Simulator,png};
