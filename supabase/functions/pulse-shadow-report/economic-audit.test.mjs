import test from "node:test";
import assert from "node:assert/strict";
import {auditShadowEconomics} from "./economic-audit.mjs";
const ss=(delay_ms,real=delay_ms,tokens=3)=>({
 target_delay_ms:delay_ms,delay_ms:real,observed_ts:"2026-10-09T20:00:00.000Z",
 status:"MODELED_QUOTE_FROM_OBSERVED_RESERVES",modeled_entry_tokens:tokens
});
const trade=(id,pnl=.01)=>({id,wallet:"W",mint:id,signal_signature:id,status:"CLOSED",
 shadow_stake_sol:0.1,net_pnl_sol:pnl,metadata:{latency_snapshots:[ss(0),ss(50,188),ss(100,188)]}});
const analysis=(id,pnl=.01)=>({
 trade_id:id,status:"CLOSED",modeled_exit_ready:true,valid_delay_points:3,
 points:[{delay_ms:0,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:pnl,modeled_gross_exit_sol:(0.1+pnl)/0.9875},
 {delay_ms:50,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:-.005,modeled_gross_exit_sol:.095/0.9875},
 {delay_ms:100,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:-.005,modeled_gross_exit_sol:.095/0.9875}]});
test("count only closed validated trades with matching original P/L and tick evidence",()=>{
 const t=[trade("a"),{...trade("bad"),net_pnl_sol:.009}];
 const a=[analysis("a"),analysis("bad")];
 const o=auditShadowEconomics(t,a);
 assert.equal(o.eligible_closed_trades,1);
 assert.equal(o.scenario_delays.find(x=>x.target_delay_ms===50).observed_count,1);
 assert.equal(o.scenario_delays.find(x=>x.target_delay_ms===50).median_observed_delay_ms,188);
 assert.equal(o.win_to_loss_50ms,1);
});
test("missing observations never treated as losses or synthetic fills",()=>{
 const a=analysis("a");a.points[1]={delay_ms:50,status:"NO_VALID_DATA"};
 const o=auditShadowEconomics([trade("a")],[a]);const x=o.scenario_delays.find(x=>x.target_delay_ms===50);
 assert.equal(x.observed_count,0);
 assert.equal(x.missing_count,1);
 assert.equal(x.delayed_same_exit_pnl_sol,null);
 assert.equal(x.profiles[1].estimated_pnl_sol,null);
});
test("Pump curve 1.25% isn't charged twice; chain base fee debited once each leg",()=>{
 const o=auditShadowEconomics([trade("a")],[analysis("a")]);
 const x=o.scenario_delays.find(x=>x.target_delay_ms===0);
 assert.ok(Math.abs(x.delayed_same_exit_pnl_sol-.01)<1e-12);
 assert.ok(Math.abs(x.profiles[0].estimated_pnl_sol-(.01-2*.000005))<1e-10);
 assert.equal(o.already_in_baseline.pump_curve_buy_fee_pct,1.25);
 assert.equal(o.complete_costs,false);
});
test("Local 0.5% on buy stake and modeled exit gross, plus priority twice",()=>{
 const o=auditShadowEconomics([trade("a")],[analysis("a")]);
 const x=o.scenario_delays[0],route=x.profiles.find(p=>p.id==="LOCAL_PRIORITY_50K");
 const gross=.11/.9875;const expected=.01-2*.000005-2*.00005-.005*(.1+gross);
 assert.ok(Math.abs(route.estimated_pnl_sol-expected)<1e-10);
 assert.equal(route.estimated_wins,1);
});
test("different subsets are never silently compared as if all 30 observed delays",()=>{
 const t=[trade("a"),trade("b")],a=[analysis("a"),analysis("b")];
 a[1].points[1]={delay_ms:50,status:"NO_VALID_DATA"};
 const o=auditShadowEconomics(t,a);const row=o.scenario_delays.find(x=>x.target_delay_ms===50);
 assert.equal(row.eligible_total,2);assert.equal(row.observed_count,1);
 assert.equal(row.missing_count,1);assert.ok(Math.abs(row.comparable_original_pnl_sol-.01)<1e-12);
});
test("invalid payloads are rejected rather than defaulting to zero",()=>{
 assert.throws(()=>auditShadowEconomics(null,[]),TypeError);
 assert.equal(auditShadowEconomics([],[]).eligible_closed_trades,0);
});
