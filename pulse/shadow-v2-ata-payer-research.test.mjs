import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {auditAtaPayerResearch}
 from "../supabase/functions/pulse-independent-quote/v2-ata-payer-research.mjs";
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM}
 from "../supabase/functions/pulse-independent-quote/v2-mint-research.mjs";
const mk=(tokenProgram,payerRole)=>({tokenProgram,payerRole});
const legacy=mk(SPL_TOKEN_PROGRAM,"RESEARCH_TAKER");
const extended=mk(TOKEN_2022_PROGRAM,"RESEARCH_TAKER");
test("two absent ATAs paid by the research taker imply reserve, NOT swap loss",()=>{
 const a=auditAtaPayerResearch({
  destinations:[legacy,extended],accounts:[null,null],
  legacyRentLamports:1488440,token2022RentByIndex:[null,1513840]});
 assert.equal(a.status,"ATA_PAYER_CONDITIONAL_REQUIREMENT_CLASSIFIED");
 assert.equal(a.missing_atas_paid_by_research_taker_in_message,2);
 assert.equal(a.research_taker_reserve_lamports,"3002280");
 assert.equal(a.other_or_unverified_payer_reserve_lamports,"0");
 assert.equal(a.paid_or_created,false);
 assert.equal(a.costsComplete,false);
 assert.equal(a.approvedForTrading,false);
 assert.equal(a.trade_executed,false);
});
test("a different signer is never charged to the research taker",()=>{
 const a=auditAtaPayerResearch({destinations:[
  legacy,mk(TOKEN_2022_PROGRAM,"OTHER_REQUIRED_SIGNER")],
  accounts:[null,null],legacyRentLamports:1488440,
  token2022RentByIndex:[null,1513840]});
 assert.equal(a.research_taker_reserve_lamports,"1488440");
 assert.equal(a.other_or_unverified_payer_reserve_lamports,"1513840");
 assert.equal(a.missing_atas_paid_by_other_required_signer,1);
 assert.equal(a.paid_or_created,false);
});
test("no rent price or unknown payer never grants complete attribution",()=>{
 const a=auditAtaPayerResearch({destinations:[legacy,extended],
  accounts:[null,null],legacyRentLamports:1488440});
 assert.equal(a.status,"ATA_PAYER_AUDIT_PARTIAL");
 assert.equal(a.research_taker_reserve_lamports,null);
 const b=auditAtaPayerResearch({
  destinations:[mk(SPL_TOKEN_PROGRAM,"OTHER_ACCOUNT_UNVERIFIED")],
  accounts:[null],legacyRentLamports:1488440});
 assert.equal(b.status,"ATA_PAYER_AUDIT_PARTIAL");
 assert.equal(b.missing_atas_with_unverified_payer,1);
 assert.equal(b.conditional_payer_attribution_complete,false);
});
test("existing ATAs don't need new rent, malformed source fails closed",()=>{
 const a=auditAtaPayerResearch({destinations:[legacy],
  accounts:[{owner:SPL_TOKEN_PROGRAM,lamports:1}]});
 assert.equal(a.status,"ATA_PAYER_CONDITIONAL_REQUIREMENT_CLASSIFIED");
 assert.equal(a.missing_atas_paid_by_research_taker_in_message,0);
 assert.equal(a.research_taker_reserve_lamports,"0");
 const b=auditAtaPayerResearch({destinations:[mk(SPL_TOKEN_PROGRAM,"UNKNOWN")],
  accounts:[null]});
 assert.equal(b.status,"ATA_PAYER_AUDIT_UNVERIFIED");
 assert.equal(b.research_taker_reserve_lamports,null);
});
test("server payer checks use public research address and ATA account 0 only, never send",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const region=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 assert.match(region,/const payerIndex=indexes\[0\],payer=allKeys\.get\(payerIndex\)/);
 assert.match(region,/payer\.equals\(researchPk\)/);
 assert.match(region,/auditAtaPayerResearch/);
 assert.match(region,/payer_audit:payerAudit/);
 assert.doesNotMatch(region,/sendRawTransaction\s*\(|sendTransaction\s*\(|signTransaction\s*\(|\.sign\s*\(/);
});
