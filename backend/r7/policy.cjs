'use strict';
class PaidGate{
 constructor({blocked=true}={}){this.blocked=blocked!==false}
 setBlocked(value){if(typeof value!=='boolean')throw Error('PAID_GATE_VALUE');this.blocked=value}
 check(d){if(this.blocked)throw Error('PAID_GLOBAL_BLOCK');if(!d||!['remote-cas','postgres-cas'].includes(d.kind)||d.verified!==true||!['independentLocalDisk','atomicCAS','survivesRestart','nonExpiring','ownerIsolation'].every(k=>d[k]===true)||typeof d.evidenceId!=='string'||!d.evidenceId||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now())throw Error('PAID_STORAGE_DURABILITY_UNVERIFIED');return true}
}
const globalPaidGate=new PaidGate();
module.exports={PaidGate,globalPaidGate};
