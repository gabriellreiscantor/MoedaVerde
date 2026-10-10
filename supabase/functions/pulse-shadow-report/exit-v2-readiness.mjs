// Stage 3: READ-ONLY V2 exit evidence. No artificial exit on absent ticks.
// Incoming rows: authenticated user's most recent 100 SHADOW trades.
const num=v=>v===null||v===undefined||v===""?null:(Number.isFinite(Number(v))?Number(v):null);
const ts=v=>{const t=Date.parse(String(v||""));return Number.isFinite(t)?t:null};
export function auditExitV2Readiness(rows=[]){
 if(!Array.isArray(rows))throw new TypeError("Expected SHADOW trade array");
 const closed=rows.filter(x=>x?.status==="CLOSED");
 const open=rows.filter(x=>x?.status==="OPEN");
 const v2=closed.filter(x=>x.exit_rule_version==="EXIT_V2_EXP");
 const v1=closed.filter(x=>x.exit_rule_version==="EXIT_V1_EXP");
 const v2ExitVerified=v2.filter(x=>x.metadata?.exit_reserve_snapshot_v1?.execution_status==="SHADOW_OBSERVED_RESERVES");
 const v2Marks=v2.filter(x=>num(x.metadata?.exit_v2_experimental?.sampled_marks)>0);
 const v2LargeGaps=v2.filter(x=>num(x.metadata?.exit_v2_experimental?.max_observed_gap_ms)>5000);
 const timeStopLate=v2.filter(x=>x.exit_reason==="TIME_STOP"&&
   num(x.metadata?.exit_v2_experimental?.last_time_stop_late_ms)>0);
 const tape=rows.filter(x=>x?.metadata?.reserve_tape_v1?.version==="RESERVE_TAPE_V1");
 const usableTape=tape.filter(x=>!x.metadata.reserve_tape_v1.truncated&&
  Array.isArray(x.metadata.reserve_tape_v1.ticks)&&x.metadata.reserve_tape_v1.ticks.length>=2);
 const gaps=[];
 let noMark=0;
 for(const row of open){
  if(!row.last_mark_ts){noMark++;continue;}
  const entry=ts(row.entry_ts),last=ts(row.last_mark_ts);
  if(entry!==null&&last!==null&&last>=entry)gaps.push(last-entry);
 }
 const durations=v2.map(x=>num(x.hold_ms)).filter(x=>x!==null&&x>=0);
 const reasons={};
 for(const t of v2){
  const k=String(t.exit_reason||"UNKNOWN");
  if(!["HARD_STOP","TAKE_PROFIT","TRAILING","TIME_STOP"].includes(k))continue;
  reasons[k]=(reasons[k]||0)+1;
 }
 const max=xs=>xs.length?Math.max(...xs):null;
 return {
  status:"EXIT_V2_OBSERVATION_AUDIT_SHADOW_ONLY",
  sample_scope:"LATEST_100_AUTHENTICATED_TRADES",
  checked_trades:rows.length,
  closed_total:closed.length,open_total:open.length,
  closed_v1:v1.length,closed_v2:v2.length,
  closed_unversioned_or_other:closed.length-v1.length-v2.length,
  v2_with_observed_exit_reserves:v2ExitVerified.length,
  v2_with_recorded_marks:v2Marks.length,
  v2_with_observed_gap_over_5s:v2LargeGaps.length,
  v2_time_stop_observed_late:timeStopLate.length,
  v2_exit_reasons:reasons,
  v2_longest_hold_ms:max(durations),
  open_without_any_last_mark:noMark,
  open_with_last_mark:gaps.length,
  reserve_tapes_all_versions:tape.length,
  nontruncated_tapes_with_multiple_ticks:usableTape.length,
  v2_costs_complete:v2.filter(x=>x.cost_model_status==="COMPLETE").length,
  monitoring_24_7:false,
  v2_proven_in_production:v2.length>0&&v2ExitVerified.length===v2.length&&v2Marks.length===v2.length,
  economically_validated:false,
  executable_fills_proven:false,
  next_gate:v2.length===0?"COLLECT_FIRST_V2_EXIT":
    v2ExitVerified.length!==v2.length?"REVIEW_MISSING_V2_EXIT_RESERVES":
    "COLLECT_MORE_INDEPENDENT_V2_EXITS_AND_TIMING_GAPS",
  caveats:[
   "V1 trades remain historical evidence, never automatically relabeled as V2.",
   "No mark or missing price cannot prove the outcome of an exit trigger.",
   "Observed mark gaps longer than 5s may hide hard stops or trailing signals.",
   "A time stop observed late is not an exit filled at the 20-second target.",
   "A V2 modeled close is NOT an on-chain execution or paid fee.",
   "Windowed SHADOW observation is not continuous 24/7 monitoring.",
   "Sparse reserve tapes cannot prove complete future market paths.",
   "Observed exit triggers and the set of selected wallets are not independent proof of profit."
  ]
 };
}
