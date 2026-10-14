import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {auditUnsignedV0Message,COMPUTE_BUDGET_ID,ATA_PROGRAM_ID}
 from "../supabase/functions/pulse-independent-quote/v2-message-cost-audit.mjs";
const ix=(programId,data)=>({programId,data:Uint8Array.from(data)});
const limit=n=>{const a=new Uint8Array(5);a[0]=2;
 new DataView(a.buffer).setUint32(1,n,true);return ix(COMPUTE_BUDGET_ID,a);};
const price=n=>{const a=new Uint8Array(9);a[0]=3;
 new DataView(a.buffer).setBigUint64(1,BigInt(n),true);return ix(COMPUTE_BUDGET_ID,a);};
test("reconciles Solana signature and priority fee with RPC estimate",()=>{
 const r=auditUnsignedV0Message({requiredSignatures:1,feeLamports:5182,
  usedCu:116326,instructions:[limit(200000),price(910),ix(ATA_PROGRAM_ID,[1])]});
 assert.equal(r.status,"FEE_RECONCILED");
 assert.equal(r.signature_base_hypothesis_lamports,"5000");
 assert.equal(r.calculated_priority_lamports,"182");
 assert.equal(r.calculated_total_lamports,"5182");
 assert.equal(r.used_compute_units,116326);
 assert.equal(r.ata_program_top_level_calls,1);
 assert.equal(r.account_creation_and_rent,"UNKNOWN_INNER_INSTRUCTIONS_UNCHECKED");
 assert.equal(r.costsComplete,false);
 assert.equal(r.executable,false);
});
test("priority uses requested limit not consumed CU, rounds up, may disagree",()=>{
 const r=auditUnsignedV0Message({requiredSignatures:1,feeLamports:5001,
  usedCu:100,instructions:[limit(200000),price(1)]});
 assert.equal(r.calculated_priority_lamports,"1");
 assert.equal(r.fee_reconciled,true);
 const mismatch=auditUnsignedV0Message({requiredSignatures:1,feeLamports:6162,
  instructions:[limit(200000),price(910)]});
 assert.equal(mismatch.fee_reconciled,false);
 const missing=auditUnsignedV0Message({requiredSignatures:1,feeLamports:5182,
  instructions:[price(910)]});
 assert.equal(missing.requested_compute_unit_limit,null);
 assert.equal(missing.calculated_priority_lamports,null);
});
test("malformed budgets and bad signer count fail closed",()=>{
 for(const instr of [
  [limit(100000),limit(200000),price(2)],
  [ix(COMPUTE_BUDGET_ID,[2,1,2])],
  [limit(1500000)]
 ]){
  assert.equal(auditUnsignedV0Message({requiredSignatures:1,instructions:instr}).status,"BLOCKED");
 }
 assert.equal(auditUnsignedV0Message({requiredSignatures:0,instructions:[]}).status,"BLOCKED");
});
test("unknown programs and ATA visible calls never certify ATA rent",()=>{
 const a=auditUnsignedV0Message({requiredSignatures:1,feeLamports:5000,
  instructions:[ix(null,[3])]});
 assert.equal(a.unresolved_lookup_program_ids,1);
 assert.equal(a.ata_program_top_level_calls,0);
 assert.equal(a.account_creation_and_rent,"UNKNOWN_INNER_INSTRUCTIONS_UNCHECKED");
});
test("Edge uses read-only instruction inspection; no transaction signing/sending",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const block=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 assert.match(block,/auditUnsignedV0Message/);
 assert.match(block,/message\.compiledInstructions\.map/);
 assert.match(block,/message_fee_breakdown:feeBreakdown/);
 assert.match(block,/getFeeForMessage/);
 assert.match(block,/simulateTransaction/);
 assert.doesNotMatch(block,/sendRawTransaction\s*\(|sendTransaction\s*\(|signTransaction\s*\(|\.sign\s*\(/);
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(ui,/DECOMPOSIÇÃO DA TAXA DA COMPRA/);
 assert.match(ui,/fee_reconciled===true/);
});