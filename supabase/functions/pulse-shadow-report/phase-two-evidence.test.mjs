import test from "node:test";
import assert from "node:assert/strict";
import {auditPhaseTwoEvidence} from "./phase-two-evidence.mjs";
function ticks(){return [
 {delay_ms:0,v_sol_raw:3e10,v_tokens_raw:1e12,observed_ts:"2026-10-09T18:00:00.000Z"},
 {delay_ms:100,v_sol_raw:3.1e10,v_tokens_raw:9.9e11,observed_ts:"2026-10-09T18:00:00.100Z"}
];}
function row(id,more={}){
 return {id,status:"CLOSED",wallet:"A",entry_ts:"2026-10-09T18:00:00Z",
 cost_model_status:"PARTIAL",metadata:{},...more};
}
const analyzed=ids=>ids.map(id=>({trade_id:id,modeled_exit_ready:true,valid_delay_points:2}));
const economy={scenario_delays:[{target_delay_ms:50,observed_count:18,median_observed_delay_ms:182.5,
 profiles:[{id:"LOCAL_PRIORITY_50K",estimated_pnl_sol:-.089206257}]}]};
const replay={summary:[{target_delay_ms:50,observed_exit_count:0}]};
test("historical data stays explicitly blocked, does not infer fill or real profits",()=>{
 const rows=Array.from({length:30},(_,i)=>row(String(i)));
 const res=auditPhaseTwoEvidence(rows,analyzed(rows.map(x=>x.id)),economy,replay);
 assert.equal(res.checked_auditable,30);
 assert.equal(res.delay_50ms.median_observed_ms,182.5);
 assert.equal(res.delay_50ms.local_assumed_pnl_sol,-.089206257);
 assert.equal(res.approved_for_real_money,false);
 assert.equal(res.stage2_completed,false);
 assert.ok(res.blockers.includes("NO_EXECUTABLE_FILL_EVIDENCE"));
 assert.ok(res.blockers.includes("OBSERVED_TAPES"));
 assert.ok(res.blockers.includes("DELAYED_LOCAL_COST_SCENARIO_NOT_POSITIVE"));
});
test("truncated and invalid reserve tapes never counted as price coverage",()=>{
 const rows=[row("a",{metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",ticks:ticks(),truncated:true}}}),
 row("b",{metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",ticks:ticks(),truncated:false}}})];
 const out=auditPhaseTwoEvidence(rows,analyzed(["a","b"]),null,null);
 assert.equal(out.criteria.find(x=>x.id==="OBSERVED_TAPES").observed,1);
 assert.equal(out.criteria.find(x=>x.id==="RETRIGGER_EXIT").observed,0);
 assert.equal(out.delay_50ms.local_assumed_pnl_sol,null);
});
test("reported COMPLETE fees alone never grants live permission",()=>{
 const rows=Array.from({length:105},(_,i)=>row(String(i),{
  wallet:"W"+i%4,
  entry_ts:"2026-10-"+String(9+i%4).padStart(2,"0")+"T18:00:00Z",
  cost_model_status:"COMPLETE",
  metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",ticks:ticks(),truncated:false}}
 }));
 const a=analyzed(rows.map(x=>x.id));
 const good={scenario_delays:[{target_delay_ms:50,observed_count:105,median_observed_delay_ms:90,
 profiles:[{id:"LOCAL_PRIORITY_50K",estimated_pnl_sol:.1}]}]};
 const d={summary:[{target_delay_ms:50,observed_exit_count:105}]};
 const out=auditPhaseTwoEvidence(rows,a,good,d);
 assert.equal(out.all_research_targets_met,true);
 assert.equal(out.stage2_completed,false);
 assert.equal(out.approved_for_real_money,false);
 assert.deepEqual(out.blockers,["NO_EXECUTABLE_FILL_EVIDENCE"]);
});
test("missing costs, sparse days and missing quotes are not silently successful",()=>{
 const out=auditPhaseTwoEvidence([row("a")],analyzed(["a"]),{scenario_delays:[]},{summary:[]});
 assert.equal(out.criteria.find(x=>x.id==="FULL_COSTS").observed,0);
 assert.equal(out.criteria.find(x=>x.id==="DAY_DIVERSITY").observed,1);
 assert.equal(out.delay_50ms.observed_quotes,0);
 assert.equal(out.delay_50ms.local_assumed_pnl_sol,null);
 assert.equal(out.all_research_targets_met,false);
});
test("invalid types reject rather than indicate zero trades",()=>{
 assert.throws(()=>auditPhaseTwoEvidence(null,[],null,null),TypeError);
 assert.throws(()=>auditPhaseTwoEvidence([],null,null,null),TypeError);
});

test("invalid reserve tick values and reversed timelines fail coverage gate",()=>{
 const good=ticks(),bad=[...ticks()];
 bad[1]={...bad[1],v_sol_raw:-1};
 const reversed=[...ticks()];
 reversed[1]={...reversed[1],delay_ms:-5};
 const rows=[
 row("ok",{metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",truncated:false,ticks:good}}}),
 row("bad",{metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",truncated:false,ticks:bad}}}),
 row("reverse",{metadata:{reserve_tape_v1:{version:"RESERVE_TAPE_V1",truncated:false,ticks:reversed}}})
 ];
 const out=auditPhaseTwoEvidence(rows,analyzed(["ok","bad","reverse"]),null,null);
 assert.equal(out.criteria.find(x=>x.id==="OBSERVED_TAPES").observed,1);
});
