import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildShadowEdgeBudget,SHADOW_EDGE_BUDGET_LIMIT} from "./shadow-edge-budget.mjs";
const trade=(sig,pnl,version="EXIT_V1_EXP",more={})=>({
 signal_signature:sig,status:"CLOSED",net_pnl_sol:pnl,shadow_stake_sol:0.1,
 cost_model_status:"PARTIAL",wallet:"wallet_a",mint:"mint_"+sig,
 entry_ts:"2026-10-10T10:00:00Z",exit_rule_version:version,...more
});
test("break-even uses the modeled net without charging curve fees twice",()=>{
 const r=buildShadowEdgeBudget({trades:[trade("1",0.02),trade("2",-0.01)]});
 assert.equal(r.status,"MODELED_ONLY");
 assert.equal(r.groups[0].trades,2);
 assert.ok(Math.abs(r.groups[0].modeledNetSol-0.01)<1e-12);
 assert.ok(Math.abs(r.groups[0].breakEvenExtraCostPerTradeSol-0.005)<1e-12);
 assert.ok(Math.abs(r.groups[0].stress[0].modeledNetAfterExtraSol-0.008)<1e-12);
 assert.ok(Math.abs(r.groups[0].stress[1].modeledNetAfterExtraSol-0.006)<1e-12);
 assert.equal(r.groups[0].partialCostTrades,2);
 assert.equal(r.approvedForTrading,false);
});
test("negative V2 has no positive extra cost room and separate cohorts",()=>{
 const r=buildShadowEdgeBudget({trades:[trade("a",0.01),trade("b",-0.04,"EXIT_V2_EXP")]});
 assert.deepEqual(r.groups.map(g=>g.label),["TODOS","EXIT_V1_EXP","EXIT_V2_EXP"]);
 assert.equal(r.groups[2].breakEvenExtraCostPerTradeSol,null);
 assert.equal(r.groups[2].trades,1);
 assert.ok(r.groups[2].stress.every(s=>s.sign==="NEGATIVE_MODEL"));
 assert.equal(r.groups[0].uniqueWallets,1);
});
test("missing, duplicate or incomplete data fails closed",()=>{
 assert.equal(buildShadowEdgeBudget({trades:[trade("a",null)]}).status,"DATA_UNAVAILABLE");
 assert.equal(buildShadowEdgeBudget({trades:[trade("a",0.01),trade("a",0.02)]}).status,"DATA_UNAVAILABLE");
 assert.equal(buildShadowEdgeBudget({trades:[trade("x",0.01)],complete:false}).status,"DATA_UNAVAILABLE");
 assert.equal(buildShadowEdgeBudget({trades:Array.from({length:SHADOW_EDGE_BUDGET_LIMIT},(_,i)=>trade(String(i),0.01))}).status,"DATA_UNAVAILABLE");
 assert.equal(buildShadowEdgeBudget({trades:[]}).status,"NO_CLOSED_SAMPLE");
});
test("negative and censored trade results are not silently treated as zero",()=>{
 const r=buildShadowEdgeBudget({trades:[trade("a",-0.01,"")]});
 assert.equal(r.status,"DATA_UNAVAILABLE");
});
test("results dashboard integrates budget, removes third-party audit and remains shadow-only",()=>{
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(js,/buildShadowEdgeBudget/);
 assert.match(js,/shadowEdgeBudgetRows/);
 assert.match(html,/id="shadowEdgeBudgetRows"/);
 assert.doesNotMatch(js,/buildReaReadinessAudit|walletReaAudit/);
 assert.doesNotMatch(html,/walletReaAudit|Auditoria REA/);
 assert.match(html,/SHADOW ONLY/);
});
