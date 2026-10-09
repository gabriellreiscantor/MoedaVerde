import test from "node:test";
import assert from "node:assert/strict";
import { auditShadowWallets } from "../supabase/functions/pulse-shadow-report/wallet-audit.mjs";

const item = (n, overrides={}) => ({
  id:"trade-"+n,wallet:"A",mint:"mint-"+(n%5),status:"CLOSED",
  net_pnl_sol:n%2 ? -0.01 : 0.02,cost_model_status:"PARTIAL",
  ...overrides,
});
const scenario = (id, pnl=.005) => ({
  trade_id:id,points:[250,500].map(delay_ms=>({
    delay_ms,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:pnl,
  })),
});

test("zero trades but recurring discovery remains discovery-only",()=>{
  const r=auditShadowWallets([],[],[{address:"W",scan_count:3,distinct_mints:7,buy_count_total:17,
    buy_sol_total:12,max_buy_sol:4,qualification:"READY_FOR_REGISTRY_C"}]);
  assert.equal(r.length,1);assert.equal(r[0].evaluation_status,"DISCOVERY_ONLY");
  assert.equal(r[0].closed_trades,0);assert.equal(r[0].discovery.scan_count,3);
  assert.equal(r[0].modeled_pnl_sol,null);assert.equal(r[0].automatically_approved,false);
});

test("one loss produces negative modeled evidence but no qualification",()=>{
  const r=auditShadowWallets([item(1,{net_pnl_sol:-0.009859758715380313})],[]);
  assert.equal(r[0].closed_trades,1);
  assert.ok(r[0].modeled_pnl_sol<0);
  assert.equal(r[0].evaluation_status,"INSUFFICIENT_SHADOW_EVIDENCE");
  assert.ok(r[0].evidence_gaps.includes("INCOMPLETE_COSTS"));
  assert.ok(r[0].evidence_gaps.includes("INSUFFICIENT_DELAY_250MS"));
  assert.equal(r[0].delayed_exit_revaluation["250ms"].mean_modeled_pnl_sol,null);
});

test("scenarios with other statuses or null outcomes are excluded",()=>{
  const r=auditShadowWallets([item(0)],[{trade_id:"trade-0",points:[
    {delay_ms:250,status:"ENTRY_AFTER_EXIT",approximate_pnl_sol:.2},
    {delay_ms:500,status:"CURVE_EXIT_REPLAY_SCENARIO",approximate_pnl_sol:null}
  ]}]);
  assert.equal(r[0].delayed_exit_revaluation["250ms"].sample_count,0);
  assert.equal(r[0].delayed_exit_revaluation["500ms"].sample_count,0);
});

test("open positions do not inflate closed sample or closed-mint diversity",()=>{
  const r=auditShadowWallets([item(1),item(2,{status:"OPEN",mint:"new-mint",net_pnl_sol:null})],[]);
  assert.equal(r[0].open_trades,1);assert.equal(r[0].closed_trades,1);
  assert.equal(r[0].distinct_mints,1);
});

test("100 percent positive fully modeled 30-trade set still requires manual review",()=>{
  const raw=Array.from({length:30},(_,n)=>item(n,{
    net_pnl_sol:.01,cost_model_status:"COMPLETE"
  }));
  const analyzed=raw.map(row=>scenario(row.id));
  const r=auditShadowWallets(raw,analyzed);
  assert.equal(r[0].closed_trades,30);
  assert.equal(r[0].modeled_win_rate_pct,100);
  assert.equal(r[0].delayed_exit_revaluation["500ms"].sample_count,30);
  assert.equal(r[0].evaluation_status,"MANUAL_RESEARCH_REVIEW_ONLY");
  assert.equal(r[0].automatically_approved,false);
  assert.deepEqual(r[0].evidence_gaps,[]);
});

test("missing cost completeness alone blocks review even with 30 successful trades",()=>{
  const raw=Array.from({length:30},(_,n)=>item(n,{net_pnl_sol:.01}));
  const r=auditShadowWallets(raw,raw.map(row=>scenario(row.id)));
  assert.ok(r[0].evidence_gaps.includes("INCOMPLETE_COSTS"));
  assert.equal(r[0].evaluation_status,"INSUFFICIENT_SHADOW_EVIDENCE");
});

test("duplicate trade ids and invalid pnl do not fabricate samples",()=>{
  const r=auditShadowWallets([item(1),item(1),item(2,{net_pnl_sol:null})],[]);
  assert.equal(r[0].closed_trades,2);assert.equal(r[0].closed_with_pnl,1);
  assert.ok(r[0].evidence_gaps.includes("MISSING_TRADE_PNL"));
});

test("discovery activity is independent of simulated copy result",()=>{
  const r=auditShadowWallets([item(1,{wallet:"W",net_pnl_sol:-.1})],[],
    [{address:"W",scan_count:8,distinct_mints:20,buy_count_total:100,buy_sol_total:250,
      qualification:"READY_FOR_REGISTRY_C"}]);
  assert.ok(r[0].modeled_pnl_sol<0);assert.equal(r[0].discovery.scan_count,8);
  assert.equal(r[0].evaluation_status,"INSUFFICIENT_SHADOW_EVIDENCE");
});
