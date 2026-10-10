import test from "node:test";
import assert from "node:assert/strict";
import {auditExitV2Readiness} from "./exit-v2-readiness.mjs";
test("historical V1 cannot be falsely counted as V2",()=>{
 const r=auditExitV2Readiness([{status:"CLOSED",exit_rule_version:"EXIT_V1_EXP",metadata:{
  exit_reserve_snapshot_v1:{execution_status:"SHADOW_OBSERVED_RESERVES"}}}]);
 assert.equal(r.closed_v1,1);assert.equal(r.closed_v2,0);
 assert.equal(r.v2_proven_in_production,false);
 assert.equal(r.next_gate,"COLLECT_FIRST_V2_EXIT");
});
test("V2 SHADOW close needs snapshot evidence",()=>{
 const r=auditExitV2Readiness([
 {status:"CLOSED",exit_rule_version:"EXIT_V2_EXP",exit_reason:"HARD_STOP",metadata:{
 exit_v2_experimental:{sampled_marks:3},
 exit_reserve_snapshot_v1:{execution_status:"SHADOW_OBSERVED_RESERVES"}}},
 {status:"CLOSED",exit_rule_version:"EXIT_V2_EXP",exit_reason:"TIME_STOP",metadata:{}}]);
 assert.equal(r.closed_v2,2);assert.equal(r.v2_with_observed_exit_reserves,1);
 assert.equal(r.v2_with_recorded_marks,1);
 assert.equal(r.v2_proven_in_production,false);
 assert.equal(r.v2_exit_reasons.HARD_STOP,1);
});
test("OPEN without marks stays OPEN, not a fabricated time stop",()=>{
 const r=auditExitV2Readiness([{status:"OPEN",last_mark_ts:null}]);
 assert.equal(r.open_total,1);assert.equal(r.open_without_any_last_mark,1);
 assert.equal(r.closed_v2,0);
 assert.equal(r.executable_fills_proven,false);
});
test("truncated or single-tick tapes excluded from usable tapes",()=>{
 const tape=ticks=>({version:"RESERVE_TAPE_V1",ticks,truncated:false});
 const r=auditExitV2Readiness([
 {status:"CLOSED",metadata:{reserve_tape_v1:tape([{},{}])}},
 {status:"CLOSED",metadata:{reserve_tape_v1:{...tape([{},{}]),truncated:true}}},
 {status:"CLOSED",metadata:{reserve_tape_v1:tape([{}])}}
 ]);
 assert.equal(r.reserve_tapes_all_versions,3);
 assert.equal(r.nontruncated_tapes_with_multiple_ticks,1);
});
test("even completed V2 observed snapshot doesn't claim economic proof",()=>{
 const r=auditExitV2Readiness([{status:"CLOSED",exit_rule_version:"EXIT_V2_EXP",metadata:{
 exit_v2_experimental:{sampled_marks:1},
 exit_reserve_snapshot_v1:{execution_status:"SHADOW_OBSERVED_RESERVES"}}}]);
 assert.equal(r.v2_proven_in_production,true);
 assert.equal(r.economically_validated,false);
 assert.equal(r.monitoring_24_7,false);
});
test("invalid input rejected",()=>assert.throws(()=>auditExitV2Readiness(null),TypeError));
