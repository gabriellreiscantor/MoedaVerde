import test from "node:test";
import assert from "node:assert/strict";
import {auditStakeSizes} from "./stake-sensitivity.mjs";

function expected(stake,fee,inSol,inTok,outSol,outTok){
  const effective=stake*1e9*(1-fee);
  const tokens=inTok-inSol*inTok/(inSol+effective);
  const gross=outSol*tokens/(outTok+tokens)/1e9;
  return {pnl:gross*(1-fee)-stake,gross,tokens};
}
const base={id:"1",status:"CLOSED",entry_protocol_fee_rate:0.0125,shadow_stake_sol:0.1,
 entry_ts:"2026-10-09T19:00:00.000Z",exit_ts:"2026-10-09T19:00:02.000Z"};
function fixture(){
 const original=expected(.1,.0125,30000000000,1000000000000,31500000000,995000000000);
 const delayed=expected(.1,.0125,30500000000,999000000000,31500000000,995000000000);
 const t={...base,net_pnl_sol:original.pnl,
  metadata:{exit_reserve_snapshot_v1:{
    execution_status:"SHADOW_OBSERVED_RESERVES",v_sol_raw:31500000000,v_tokens_raw:995000000000,
    token_decimals_assumed:6,observed_ts:"2026-10-09T19:00:02.000Z"},
    latency_snapshots:[
      {target_delay_ms:0,delay_ms:0,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
       v_sol_raw:30000000000,v_tokens_raw:1000000000000,observed_ts:"2026-10-09T19:00:00.000Z"},
      {target_delay_ms:50,delay_ms:180,status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",
       v_sol_raw:30500000000,v_tokens_raw:999000000000,observed_ts:"2026-10-09T19:00:00.180Z"}]}};
 const a={trade_id:"1",status:"CLOSED",modeled_exit_ready:true,points:[
  {delay_ms:0,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:original.pnl},
  {delay_ms:50,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:delayed.pnl}
 ]};
 return {t,a,original,delayed};
}
test("historical 0.1 SOL baseline agrees with existing curve mathematics",()=>{
 const {t,a,original,delayed}=fixture();
 const audit=auditStakeSizes([t],[a]);
 assert.equal(audit.usable_original_trades,1);
 const x=audit.rows.find(x=>x.stake_sol===.1&&x.target_delay_ms===0);
 assert.ok(Math.abs(x.curve_only_pnl_sol-original.pnl)<1e-9);
 const y=audit.rows.find(x=>x.stake_sol===.1&&x.target_delay_ms===50);
 assert.ok(Math.abs(y.curve_only_pnl_sol-delayed.pnl)<1e-9);
 assert.equal(y.median_actual_delay_ms,180);
});
test("smaller entries are repriced from reserves, not linearly scaled from 0.1 SOL",()=>{
 const {t,a}=fixture();
 const o=auditStakeSizes([t],[a]);
 const little=o.rows.find(x=>x.stake_sol===.01&&x.target_delay_ms===0);
 const large=o.rows.find(x=>x.stake_sol===.1&&x.target_delay_ms===0);
 const exact=expected(.01,.0125,30000000000,1000000000000,31500000000,995000000000);
 assert.ok(Math.abs(little.curve_only_pnl_sol-exact.pnl)<1e-10);
 assert.ok(Math.abs(little.curve_only_pnl_sol-large.curve_only_pnl_sol/10)>1e-9);
});
test("subtracts two Solana base fees and percent provider fees once per leg",()=>{
 const {t,a}=fixture();
 const audit=auditStakeSizes([t],[a]);
 const x=audit.rows.find(x=>x.stake_sol===.02&&x.target_delay_ms===0);
 const original=expected(.02,.0125,30000000000,1000000000000,31500000000,995000000000);
 const network=x.route_scenarios.find(x=>x.route_id==="BASE_NETWORK_ONLY");
 const local=x.route_scenarios.find(x=>x.route_id==="LOCAL_PRIORITY_50K");
 assert.ok(Math.abs(network.estimated_pnl_sol-(original.pnl-.00001))<1e-10);
 assert.ok(Math.abs(local.estimated_pnl_sol-(original.pnl-.00011-.005*(.02+original.gross)))<1e-10);
});
test("excludes missing late samples rather than assigning zero return",()=>{
 const {t,a}=fixture();
 t.metadata.latency_snapshots=t.metadata.latency_snapshots.slice(0,1);
 a.points=a.points.slice(0,1);
 const o=auditStakeSizes([t],[a]);
 const late=o.rows.find(x=>x.stake_sol===.01&&x.target_delay_ms===50);
 assert.equal(late.observed_count,0);assert.equal(late.missing_count,1);
 assert.equal(late.curve_only_pnl_sol,null);
 assert.equal(late.route_scenarios[0].estimated_pnl_sol,null);
});
test("rejects invalid originals, after-exit entry and closed trade without reserve evidence",()=>{
 const {t,a}=fixture();
 const x=auditStakeSizes([{...t,net_pnl_sol:999}],[a]);
 assert.equal(x.usable_original_trades,0);
 t.metadata.latency_snapshots[1].observed_ts="2026-10-09T19:00:03.000Z";
 const o=auditStakeSizes([t],[a]);
 assert.equal(o.usable_original_trades,1);
 assert.equal(o.rows.find(x=>x.stake_sol===.02&&x.target_delay_ms===50).observed_count,0);
});
test("no orders, incomplete cost markers and bounded defined stakes",()=>{
 const {t,a}=fixture();
 const o=auditStakeSizes([t],[a]);
 assert.equal(o.real_execution_enabled,false);
 assert.deepEqual(o.stake_sizes_sol,[.01,.02,.05,.1]);
 assert.equal(o.rows.length,8);
 assert.throws(()=>auditStakeSizes({},[]),TypeError);
});
