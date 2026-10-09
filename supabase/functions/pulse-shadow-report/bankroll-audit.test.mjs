import test from "node:test";
import assert from "node:assert/strict";
import {auditCapital,simulateCapital} from "./bankroll-audit.mjs";
const base=Date.parse("2026-10-09T20:00:00.000Z");
const ts=ms=>new Date(base+ms).toISOString();
function quote(stake,inSol,inTok,outSol,outTok,fee=.0125){
 const raw=inTok*(stake*1e9*(1-fee))/(inSol+stake*1e9*(1-fee));
 return outSol*raw/(outTok+raw)/1e9*(1-fee)-stake;
}
function trade(id,start,end,outSol=31.5e9){
 const inSol=30e9,inTok=1e12,outTok=995e9;
 const pnl=quote(.1,inSol,inTok,outSol,outTok);
 const raw={id,signal_signature:id,wallet:"walletA",mint:id,
  status:"CLOSED",shadow_stake_sol:.1,entry_protocol_fee_rate:.0125,
  net_pnl_sol:pnl,entry_ts:ts(start),exit_ts:ts(end),metadata:{
   latency_snapshots:[{target_delay_ms:0,delay_ms:0,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
     observed_ts:ts(start),v_sol_raw:inSol,v_tokens_raw:inTok}],
   exit_reserve_snapshot_v1:{execution_status:"SHADOW_OBSERVED_RESERVES",
     observed_ts:ts(end),v_sol_raw:outSol,v_tokens_raw:outTok,token_decimals_assumed:6}
  }};
 const analysis={trade_id:id,status:"CLOSED",modeled_exit_ready:true,
  points:[{delay_ms:0,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:pnl}]};
 return {raw,analysis};
}
const audit=(pairs,opts)=>simulateCapital(pairs.map(t=>t.raw),
 pairs.map(t=>t.analysis),opts);
test("no free reuse: overlapping trades are skipped, later trades reuse settled capital",()=>{
 const x=audit([trade("a",0,2000),trade("b",300,1000),trade("c",2400,3000)]);
 assert.equal(x.accepted_trades,2);
 assert.equal(x.skipped_due_to_overlap,1);
 assert.equal(x.one_position_at_a_time,true);
 assert.equal(x.trade_audit.length,2);
 assert.equal(x.trade_audit[1].trade_id,"c");
});
test("0.02 SOL entry cannot start if 0.02 SOL bankroll cannot also pay buy costs",()=>{
 const x=audit([trade("a",0,2000)],{initial_sol:.02,stake_sol:.02,max_realized_loss_sol:.01});
 assert.equal(x.accepted_trades,0);
 assert.equal(x.skipped_due_to_insufficient_funds,1);
 assert.equal(x.modeled_net_pnl_sol,0);
});
test("provider charges and network fees subtracted once each leg, curve fees already priced",()=>{
 const t=trade("a",0,1000);
 const x=audit([t]);
 const gross=quote(.02,30e9,1e12,31.5e9,995e9)+.02;
 // gross includes sell fee already -> reverse it before computing provider sell fee
 const grossBeforeExitCurve=gross/(1-.0125);
 const expected=quote(.02,30e9,1e12,31.5e9,995e9)-.005*(.02+grossBeforeExitCurve)-.00011;
 assert.ok(Math.abs(x.modeled_net_pnl_sol-expected)<1e-10);
 assert.ok(Math.abs(x.final_balance_sol-(.2+expected))<1e-10);
});
test("realized loss cap halts new orders but never promises stop fill",()=>{
 const a=trade("a",0,1000,4e9),b=trade("b",1200,2100);
 const x=audit([a,b]);
 assert.equal(x.accepted_trades,1);
 assert.equal(x.halted_on_loss_limit,true);
 assert.equal(x.skipped_after_loss_halt,1);
 assert.ok(x.modeled_net_pnl_sol<-.01);
});
test("missing/invalid reserve evidence is excluded instead of fabricated backtest",()=>{
 const a=trade("a",0,900),b=trade("b",1100,2300);
 b.raw.net_pnl_sol=42;
 const x=audit([a,b]);
 assert.equal(x.accepted_trades,1);
 assert.equal(x.excluded_missing_or_inconsistent_data,1);
});
test("repeated signal doesn't count two positions; runs keep strictly bounded assumptions",()=>{
 const a=trade("a",0,900),b=trade("b",1100,2300);
 b.raw.signal_signature=a.raw.signal_signature;
 const x=audit([a,b]);
 assert.equal(x.accepted_trades,1);
 assert.equal(x.excluded_duplicate,1);
 const all=auditCapital([a.raw],[a.analysis]);
 assert.equal(all.cases.length,2);
 assert.equal(all.execution_enabled,false);
 assert.equal(all.cost_model_complete,false);
 assert.deepEqual(all.cases.map(x=>x.stake_sol),[.01,.02]);
});
test("negative/nonfinite inputs are rejected and model never handles signing",()=>{
 const a=trade("a",0,900);
 assert.throws(()=>simulateCapital(null,[]),TypeError);
 assert.throws(()=>audit([a],{initial_sol:0,stake_sol:.02,max_realized_loss_sol:.01}),RangeError);
});

test("paired immediate vs delayed 50ms cases use the exact same trade IDs, not 30 vs 18",()=>{
 const a=trade("a",0,1000,31.5e9),b=trade("b",1100,2000,31.5e9);
 // a has a valid tick at 175ms; b has none, so both paired scenarios must use only a.
 const seen=ts(175);
 const inSol=31e9,inTok=999e9;
 const exit=b.raw.metadata.exit_reserve_snapshot_v1;
 const ea=a.raw.metadata.exit_reserve_snapshot_v1;
 a.raw.metadata.latency_snapshots.push({
  target_delay_ms:50,delay_ms:175,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
  observed_ts:seen,v_sol_raw:inSol,v_tokens_raw:inTok
 });
 a.analysis.points.push({delay_ms:50,status:"CURVE_EXIT_REPLAY_SCENARIO",
  approximate_pnl_sol:quote(.1,inSol,inTok,Number(ea.v_sol_raw),Number(ea.v_tokens_raw))});
 const r=auditCapital([a.raw,b.raw],[a.analysis,b.analysis]);
 assert.equal(r.paired_trade_count,1);
 for(const stake of [.01,.02]){
  const immediate=r.paired_cases.find(x=>x.stake_sol===stake&&x.target_delay_ms===0);
  const delayed=r.paired_cases.find(x=>x.stake_sol===stake&&x.target_delay_ms===50);
  assert.equal(immediate.accepted_trades,1);
  assert.equal(delayed.accepted_trades,1);
  assert.equal(immediate.trade_audit[0].trade_id,"a");
  assert.equal(delayed.trade_audit[0].trade_id,"a");
  assert.equal(delayed.trade_audit[0].entry_ts,seen);
  assert.equal(immediate.sample_restricted_to_paired_ids,true);
  assert.equal(delayed.sample_restricted_to_paired_ids,true);
 }
 assert.equal(r.cases[0].accepted_trades,2);
});
test("late quote after original exit never qualifies as an executed trade",()=>{
 const a=trade("a",0,1000);
 a.raw.metadata.latency_snapshots.push({
  target_delay_ms:50,delay_ms:175,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
  observed_ts:ts(1200),v_sol_raw:31e9,v_tokens_raw:999e9
 });
 a.analysis.points.push({delay_ms:50,status:"CURVE_EXIT_REPLAY_SCENARIO",
  approximate_pnl_sol:quote(.1,31e9,999e9,31.5e9,995e9)});
 const r=auditCapital([a.raw],[a.analysis]);
 assert.equal(r.paired_trade_count,0);
 assert.equal(r.paired_cases[0].accepted_trades,0);
});
test("finite delayed observations must align with benchmark quote and curve reconciliation",()=>{
 const a=trade("a",0,1000);
 a.raw.metadata.latency_snapshots.push({
  target_delay_ms:50,delay_ms:180,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
  observed_ts:ts(180),v_sol_raw:31e9,v_tokens_raw:999e9
 });
 a.analysis.points.push({delay_ms:50,status:"CURVE_EXIT_REPLAY_SCENARIO",
  approximate_pnl_sol:9000});
 const r=auditCapital([a.raw],[a.analysis]);
 assert.equal(r.paired_trade_count,0);
});
