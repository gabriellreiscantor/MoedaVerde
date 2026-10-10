import test from "node:test";
import assert from "node:assert/strict";
import {EXIT_V2_RULE_VERSION,EXIT_V2_RULES,evaluateExitV2,applyExitV2} from "./exit-engine-v2.mjs";
import {WSOL} from "./quote-diagnostics.mjs";
const now=1791600000000;
const reserves=(sol=40000000000,tokens=800000000000000)=>({
 quoteMint:WSOL,quoteTokenDecimals:9,vSolInBondingCurve:sol,
 vQuoteInBondingCurve:sol,vTokensInBondingCurve:tokens});
const pos=(more={})=>({status:"OPEN",entry_ts:new Date(now).toISOString(),
 entry_tokens:2000000,shadow_stake_sol:0.1,entry_protocol_fee_rate:0.0125,
 metadata:{},max_favorable_excursion_pct:null,max_adverse_excursion_pct:null,...more});
test("version and thresholds unchanged from V1",()=>{
 assert.equal(EXIT_V2_RULE_VERSION,"EXIT_V2_EXP");
 assert.deepEqual([EXIT_V2_RULES.hardStopPct,EXIT_V2_RULES.takeProfitPct,
 EXIT_V2_RULES.trailingActivationPct,EXIT_V2_RULES.trailingGivebackPct,
 EXIT_V2_RULES.timeStopMs,EXIT_V2_RULES.timeStopMinNetPct],[-8,12,6,3,20000,2]);
});
test("reject non-SOL quote, pumpswap, invalid reserve without altering position",()=>{
 for(const raw of [{...reserves(),quoteMint:"DifferentToken"},
 {...reserves(),source:"pumpswap"},
 {...reserves(),vSolInBondingCurve:null,vQuoteInBondingCurve:undefined}]){
  const p=pos(),before=JSON.stringify(p);
  const r=evaluateExitV2(p,raw,now+100);
  assert.equal(r.status,"REJECTED_TICK");
  assert.equal(applyExitV2(p,r),false);
  assert.equal(JSON.stringify(p),before);
 }
});
test("reject duplicates, backdated ticks and missing fee",()=>{
 assert.equal(evaluateExitV2(pos(),reserves(),now-1).reject_reason,"BEFORE_ENTRY_OR_BAD_TIMESTAMP");
 assert.equal(evaluateExitV2(pos({last_mark_ts:new Date(now+120).toISOString()}),reserves(),now+120).reject_reason,"STALE_OR_OUT_OF_ORDER_TICK");
 assert.equal(evaluateExitV2(pos({entry_protocol_fee_rate:null}),reserves(),now+120).reject_reason,"INVALID_ENTRY_OR_FEE");
});
test("a valid price marks a position; MFE absent must not become zero",()=>{
 const p=pos(),r=evaluateExitV2(p,reserves(),now+500);
 assert.equal(r.status,"VALID_SHADOW_MARK");
 assert.equal(r.net_pct,r.mfe_pct);assert.equal(r.net_pct,r.mae_pct);
 assert.equal(applyExitV2(p,r),true);
 assert.equal(p.metadata.exit_v2_experimental.sampled_marks,1);
 assert.equal(p.last_mark_ts,new Date(now+500).toISOString());
 assert.equal(r.execution_proven,false);
});
test("hard stop triggers only with a valid observed tick",()=>{
 const p=pos(),r=evaluateExitV2(p,reserves(25000000000),now+1000);
 assert.equal(r.exit_reason,"HARD_STOP");applyExitV2(p,r);
 assert.equal(p.status,"CLOSED");assert.equal(p.exit_rule_version,"EXIT_V2_EXP");
 assert.equal(p.metadata.exit_reserve_snapshot_v1.execution_status,"SHADOW_OBSERVED_RESERVES");
 assert.equal(p.metadata.exit_simulated_not_executed,true);
});
test("time stop never triggers just because clock moved without price tick",()=>{
 const p=pos();
 assert.equal(p.status,"OPEN");
 const r=evaluateExitV2(p,reserves(),now+21000);
 assert.equal(r.status,"VALID_SHADOW_MARK");assert.equal(r.exit_reason,"TIME_STOP");
 applyExitV2(p,r);assert.equal(p.status,"CLOSED");
});
test("track MFE across valid ticks and do not close on rejected out-of-order tick",()=>{
 const p=pos(),r=evaluateExitV2(p,reserves(43000000000),now+100);
 assert.equal(r.status,"VALID_SHADOW_MARK");applyExitV2(p,r);
 const originalMfe=p.max_favorable_excursion_pct;
 const rejected=evaluateExitV2(p,reserves(30000000000),now+99);
 assert.equal(rejected.status,"REJECTED_TICK");
 assert.equal(p.max_favorable_excursion_pct,originalMfe);
});
