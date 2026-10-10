import test from "node:test";
import assert from "node:assert/strict";
import {getQuoteReserveEvidence,WSOL} from "./quote-diagnostics.mjs";
import {modelShadowCurveEntry} from "./quote-builder.mjs";
import {decideShadowCopy} from "./shadow-entry-gate.mjs";
import {evaluateExitV2,applyExitV2,EXIT_V2_RULE_VERSION} from "./exit-engine-v2.mjs";
const t=1791600000000;
const reserves=s=>({txType:"buy",quoteMint:WSOL,quoteTokenDecimals:9,
  vSolInBondingCurve:s,vQuoteInBondingCurve:s,vTokensInBondingCurve:800000000000000});
const entryEvent={provider:"pumpdev",signature:"entry",wallet:"B1",mint:"MINT",
 receivedTsMs:t,raw:reserves(40000000000)};
function base(){
 const p=modelShadowCurveEntry(entryEvent,1);
 assert.ok(p);assert.equal(p.metadata.shadow_only,true);return p;
}
test("realistic SHADOW pipeline: B PASS > entry > TP tick > modeled CLOSE",()=>{
 const decision=decideShadowCopy({side:"BUY",category:"B",mintAlreadyReserved:false,reservedMintCount:0});
 assert.equal(decision.decision,"PASS");
 const p=base();const mark=evaluateExitV2(p,{...reserves(50000000000),signature:"new-1"},t+600);
 assert.equal(mark.status,"VALID_SHADOW_MARK");
 assert.equal(mark.exit_reason,"TAKE_PROFIT");
 assert.equal(applyExitV2(p,mark),true);
 assert.equal(p.status,"CLOSED");assert.equal(p.exit_rule_version,EXIT_V2_RULE_VERSION);
 assert.equal(p.metadata.exit_reserve_snapshot_v1.execution_status,"SHADOW_OBSERVED_RESERVES");
 assert.ok(p.net_pnl_sol>0);
 assert.equal(p.metadata.exit_simulated_not_executed,true);
});
test("TRAILING only after previous observed profit: subsequent valid price falls",()=>{
 const p=base();
 const first=evaluateExitV2(p,{...reserves(44000000000),signature:"mark-1"},t+250);
 assert.equal(first.status,"VALID_SHADOW_MARK");
 assert.ok(first.net_pct>6&&first.net_pct<12);
 assert.equal(first.exit_reason,null);applyExitV2(p,first);
 const second=evaluateExitV2(p,{...reserves(42500000000),signature:"mark-2"},t+500);
 assert.equal(second.exit_reason,"TRAILING");
 applyExitV2(p,second);assert.equal(p.exit_reason,"TRAILING");
 assert.equal(p.metadata.exit_v2_experimental.sampled_marks,2);
});
test("hard stop takes priority over time stop if first tick arrives late",()=>{
 const p=base();
 const r=evaluateExitV2(p,{...reserves(30000000000),signature:"late"},t+26000);
 assert.equal(r.exit_reason,"HARD_STOP");
 applyExitV2(p,r);
 assert.equal(p.exit_reason,"HARD_STOP");
});
test("time stop only materializes after valid later tick, not from clock alone",()=>{
 const p=base();assert.equal(p.status,"OPEN");
 const r=evaluateExitV2(p,{...reserves(40000000000),signature:"late"},t+24000);
 assert.equal(r.exit_reason,"TIME_STOP");
 applyExitV2(p,r);
 assert.equal(p.metadata.exit_v2_experimental.last_time_stop_late_ms,4000);
});
test("missing quote and C are NOT modelable copy orders",()=>{
 const ignored=decideShadowCopy({side:"BUY",category:"C",mintAlreadyReserved:false,reservedMintCount:0});
 assert.equal(ignored.decision,"SKIP");
 const p=base(),old=JSON.stringify(p);
 const wrong=evaluateExitV2(p,{...reserves(40000000000),quoteMint:"Other"},t+22000);
 assert.equal(wrong.status,"REJECTED_TICK");
 assert.equal(applyExitV2(p,wrong),false);
 assert.equal(JSON.stringify(p),old);
 assert.equal(getQuoteReserveEvidence({provider:"pumpdev",raw:{...reserves(40e9),source:"pumpswap"}}).status,"UNSUPPORTED_POOL_MODEL");
});
