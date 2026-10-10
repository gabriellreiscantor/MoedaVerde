import test from "node:test";
import assert from "node:assert/strict";
import {replayDelayedExit,auditDelayedExits} from "../supabase/functions/pulse-shadow-report/delayed-exit-replay.mjs";
const origin=Date.parse("2026-10-10T20:00:00.000Z");
const mk=(delay,sol,tokens)=>({delay_ms:delay,v_sol_raw:sol,
 v_tokens_raw:tokens,observed_ts:new Date(origin+delay).toISOString()});
function trade(){
 const ticks=[
 mk(1,30e9,1e12),mk(100,30e9,1e12),mk(200,40e9,7e11),
 mk(300,40e9,7e11),mk(350,60e9,6e11),mk(550,40e9,7e11)
 ];
 return {id:"v2-01",status:"CLOSED",exit_rule_version:"EXIT_V2_EXP",
   exit_reason:"TAKE_PROFIT",net_pnl_sol:0.01,
   entry_ts:new Date(origin).toISOString(),
   exit_ts:new Date(origin+200).toISOString(),
   shadow_stake_sol:.1,entry_protocol_fee_rate:.0125,
   metadata:{
    exit_reserve_snapshot_v1:{execution_status:"SHADOW_OBSERVED_RESERVES",
     observed_ts:new Date(origin+200).toISOString(),v_sol_raw:40e9,v_tokens_raw:7e11},
    reserve_tape_v1:{version:"RESERVE_TAPE_V1",ticks,truncated:false}
   }};
}
test("target delay is not misreported as the observed wallet entry delay",()=>{
 const v=replayDelayedExit(trade(),250);
 assert.equal(v.status,"TRIGGER_OBSERVED_SPARSE_TICK");
 assert.equal(v.observed_entry_delay_ms,300);
 assert.equal(v.observed_entry_overshoot_ms,50);
 assert.equal(v.reference_exit_delay_ms,200);
 assert.equal(v.entry_at_or_after_reference_exit,true);
 assert.equal(v.execution_proven,false);
});
test("replay separates entry before reference close from post-close counterfactual",()=>{
 const before=replayDelayedExit(trade(),100), after=replayDelayedExit(trade(),250);
 assert.equal(before.entry_at_or_after_reference_exit,false);
 assert.equal(before.observed_entry_delay_ms,100);
 assert.equal(after.entry_at_or_after_reference_exit,true);
 const report=auditDelayedExits([trade()]);
 const row100=report.summary.find(x=>x.target_delay_ms===100);
 const row250=report.summary.find(x=>x.target_delay_ms===250);
 assert.equal(row100.before_reference_close_count,1);
 assert.equal(row100.at_or_after_reference_close_count,0);
 assert.equal(row250.before_reference_close_count,0);
 assert.equal(row250.at_or_after_reference_close_count,1);
 assert.equal(row250.before_reference_modeled_pnl_sol,null);
 assert.equal(row250.sampled_entry_actual_p50_ms,300);
 assert.equal(report.v2_case_studies.length,1);
 assert.equal(report.v2_case_studies[0].scenarios.length,2);
});
test("missing post-entry exit remains censored and never becomes zero pnl",()=>{
 const v=replayDelayedExit(trade(),500);
 assert.equal(v.status,"CENSORED_NO_POST_ENTRY_TICK");
 assert.equal(v.modeled_pnl_sol,null);
 assert.equal(v.observed_entry_delay_ms,550);
 assert.equal(v.entry_at_or_after_reference_exit,true);
});
test("reject wrong tape clock and missing original exit anchor",()=>{
 const drift=trade();
 drift.metadata.reserve_tape_v1.ticks[1].observed_ts=new Date(origin+110).toISOString();
 assert.equal(replayDelayedExit(drift,100).status,"TAPE_CLOCK_OFFSET_MISMATCH");
 const mismatch=trade();
 mismatch.metadata.exit_reserve_snapshot_v1.v_sol_raw=47e9;
 assert.equal(replayDelayedExit(mismatch,250).status,"REFERENCE_EXIT_NOT_IN_TAPE");
 const missingExit=trade();
 missingExit.exit_ts=null;
 assert.equal(replayDelayedExit(missingExit,250).status,"INVALID_ORIGINAL_TRADE_TIMELINE");
});
test("refuse inverted timelines, old trades without tape and invalid input",()=>{
 const t=trade();t.exit_ts=new Date(origin-1).toISOString();
 assert.equal(replayDelayedExit(t,250).status,"INVALID_ORIGINAL_TRADE_TIMELINE");
 assert.equal(replayDelayedExit({status:"CLOSED"},250).status,"NO_RESERVE_TAPE");
 assert.throws(()=>auditDelayedExits(null),TypeError);
});
