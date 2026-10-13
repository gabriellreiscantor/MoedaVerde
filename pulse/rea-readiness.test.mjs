import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildReaReadinessAudit,REA_AUDIT_VERSION} from "./rea-readiness.mjs";
const sample=(status="PROSPECTIVE_SPARSE_TAPE_VERIFIED")=>({
 provider_status:{
  probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE",
  prospective_tape:{
   status,provider_connected:true,subscription_ack_not_verified:true,
   feed_event_persistence:{status:"VERIFIED_EVENT_ROWS",missing_event_count:0},
   followups:[{signal_received_ts:"2026-10-11T10:00:00Z",baseline_valid:true,
    signal_eligible_for_followup:true,token_subscription_requested:true,executable_fill:false}]
  }
 }
});
const ranking={status:"RESEARCH_ONLY",rows:[{
 marks5:1,marks15:1,marks30:0,copyability:{sampledSignals:1,excludedSignals:1}
}]};
test("REA readiness reports real evidence as partial without ever approving trading",()=>{
 const a=buildReaReadinessAudit({ranking,tapes:[sample(),sample("INCOMPLETE_PROSPECTIVE_COLLECTION")],
  shadowTrades:[{status:"CLOSED",cost_model_status:"PARTIAL"}]});
 assert.equal(a.version,REA_AUDIT_VERSION);
 assert.equal(a.gates.length,10);
 assert.equal(a.satisfied,0);
 assert.equal(a.approvedForTrading,false);
 assert.equal(a.metrics.prospectiveWindows,2);
 assert.equal(a.metrics.verifiedWindows,1);
 assert.equal(a.metrics.incompleteWindows,1);
 assert.equal(a.metrics.confirmedSubscriptionAckWindows,0);
 assert.equal(a.metrics.unverifiedAckWindows,1);
 assert.equal(a.metrics.eligibleSignals,1);
 assert.equal(a.metrics.excludedSignals,1);
 assert.equal(a.metrics.independentTradeMarks,2);
 assert.equal(a.metrics.eligibleUtcDays,1);
 assert.equal(a.metrics.shadowCostPartial,1);
 assert.equal(a.gates.find(g=>g.id==="ENTRADA").status,"NAO_COMPROVADO");
 assert.equal(a.gates.find(g=>g.id==="COBERTURA").status,"PARCIAL");
});
test("missing data fails closed and cannot become a 10/10",()=>{
 for(const v of [{},{ranking:null,tapes:[]},{ranking, tapes:null}]){
  const a=buildReaReadinessAudit(v);
  assert.equal(a.status,"DATA_UNAVAILABLE");
  assert.equal(a.approvedForTrading,false);
  assert.equal(a.gates.length,0);
 }
});
test("false or absent ACK-unverified flag does not fabricate an independently proven ACK",()=>{
 const a=sample();delete a.provider_status.prospective_tape.subscription_ack_not_verified;
 const b=sample();b.provider_status.prospective_tape.subscription_ack_not_verified=false;
 const result=buildReaReadinessAudit({ranking,tapes:[a,b]});
 assert.equal(result.metrics.confirmedSubscriptionAckWindows,0);
 assert.equal(result.gates.find(g=>g.id==="COBERTURA").status,"PARCIAL");
});
test("prospective day counts deduplicate UTC dates, exclude bad windows and censored quotes",()=>{
 const a=sample();a.provider_status.prospective_tape.followups.push({
  signal_received_ts:"2026-10-12T01:00:00Z",baseline_valid:true,
  signal_eligible_for_followup:true,token_subscription_requested:true,executable_fill:false
 });
 const b=sample();b.provider_status.prospective_tape.feed_event_persistence.missing_event_count=1;
 b.provider_status.prospective_tape.followups[0].signal_received_ts="2026-10-13T10:00:00Z";
 const result=buildReaReadinessAudit({ranking,tapes:[a,b]});
 assert.equal(result.metrics.eligibleUtcDays,2);
 assert.equal(result.metrics.verifiedWindows,1);
 assert.equal(result.metrics.independentArrivalQuotesVerified,0);
 assert.equal(result.metrics.executableFillsVerified,0);
});
test("dashboard renders 10-point REA ledger and does not imply trading approval",()=>{
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(js,/buildReaReadinessAudit/);
 assert.match(js,/walletReaAuditRows/);
 assert.match(js,/walletReaAuditSummary/);
 assert.match(html,/id="walletReaAuditRows"/);
 assert.match(html,/id="walletReaAuditSummary"/);
 assert.match(js,/approvedForTrading:false|sem autorizaç[aã]o|Nenhuma autorização/i);
});
