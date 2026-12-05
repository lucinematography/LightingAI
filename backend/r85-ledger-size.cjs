'use strict';
// One read-only measurement. Never return ledger contents or raw client errors.
async function inspectLedgerSize(executor){
 try{
  const row=await executor.run(`BEGIN READ ONLY;
SET LOCAL statement_timeout='2000ms';
SET LOCAL lock_timeout='1000ms';
SELECT json_build_object('payloadBytes',octet_length(payload),'ledgerVersion',version)
FROM lightingai_r7_v1.ledger WHERE id=1;
COMMIT;`);
  if(!row||!Number.isSafeInteger(row.payloadBytes)||row.payloadBytes<0||row.payloadBytes>32000000||!Number.isSafeInteger(row.ledgerVersion)||row.ledgerVersion<0)throw Error();
  return {ledgerPayloadBytes:row.payloadBytes,ledgerVersion:row.ledgerVersion};
 }catch{throw Error('R85_LEDGER_SIZE_UNAVAILABLE')}
}
module.exports={inspectLedgerSize};
