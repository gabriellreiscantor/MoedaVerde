import test from "node:test";
import assert from "node:assert/strict";
import {EXIT_V2_RULE_VERSION,evaluateExitV2,applyExitV2} from "./exit-engine-v2.mjs";
const t0=1791600000000;
const valid={quoteMint:"So11111111111111111111111111111111111111112",
 quoteTokenDecimals:9,txType:"buy",vSolInBondingCurve:40e9,
 vQuoteInBondingCurve:40e9,vTokensInBondingCurve:8e14};
const trade=(metadata={})=>({status:"OPEN",entry_ts:new Date(t0).toISOString(),
 signal_signature:"entry",entry_tokens:2000000,shadow_stake_sol:0.1,
 entry_protocol_fee_rate:0.0125,metadata});
test("deny non-swap provider control events",()=>{
 assert.equal(evaluateExitV2(trade(),{...valid,txType:"create"},t0+500).reject_reason,"NON_SWAP_TICK");
});
test("deny own entry as exit, even with reserves",()=>{
 assert.equal(evaluateExitV2(trade(),{...valid,signature:"entry"},t0+500).reject_reason,"OWN_ENTRY_TICK");
});
test("dedupe duplicate transaction signatures across times",()=>{
 const p=trade(),r=evaluateExitV2(p,{...valid,signature:"swap1"},t0+500);
 assert.equal(r.status,"VALID_SHADOW_MARK");
 assert.equal(applyExitV2(p,r),true);
 const replay=evaluateExitV2(p,{...valid,signature:"swap1"},t0+1000);
 assert.equal(replay.reject_reason,"DUPLICATE_TRADE_SIGNATURE");
 assert.equal(p.metadata.exit_v2_experimental.sampled_marks,1);
});
test("capture gaps, evidence and time-stop lateness with observed late tick",()=>{
 const p=trade();
 const first=evaluateExitV2(p,{...valid,signature:"tick1"},t0+1000);
 applyExitV2(p,first);
 const last=evaluateExitV2(p,{...valid,signature:"tick2"},t0+27000);
 assert.equal(last.exit_reason,"TIME_STOP");
 applyExitV2(p,last);
 assert.equal(p.status,"CLOSED");
 assert.equal(p.exit_rule_version,EXIT_V2_RULE_VERSION);
 assert.equal(p.metadata.exit_v2_experimental.max_observed_gap_ms,26000);
 assert.equal(p.metadata.exit_v2_experimental.last_time_stop_late_ms,7000);
 assert.equal(p.metadata.exit_v2_experimental.sampled_marks,2);
 assert.equal(p.metadata.exit_simulated_not_executed,true);
});
test("reject mismatched declared token decimals",()=>{
 assert.equal(evaluateExitV2(trade(),{...valid,tokenDecimals:9},t0+200).reject_reason,
  "TOKEN_DECIMALS_NOT_SIX");
});
test("dedupe and time invalid tick do not change position",()=>{
 const p=trade(),before=JSON.stringify(p);
 const r=evaluateExitV2(p,{...valid,signature:"entry"},t0+1000);
 assert.equal(applyExitV2(p,r),false);
 assert.equal(JSON.stringify(p),before);
});
test("bounded recent signatures avoid metadata explosion",()=>{
 const p=trade({exit_v2_experimental:{recent_tick_signatures:Array.from({length:70},(_,i)=>"old"+i),sampled_marks:70}});
 const x=evaluateExitV2(p,{...valid,signature:"new"},t0+150);
 assert.equal(x.status,"VALID_SHADOW_MARK");
 applyExitV2(p,x);
 assert.equal(p.metadata.exit_v2_experimental.recent_tick_signatures.length,32);
});
