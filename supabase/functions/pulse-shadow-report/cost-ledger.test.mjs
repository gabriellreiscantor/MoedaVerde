import test from "node:test";
import assert from "node:assert/strict";
import {auditCostLedger} from "./cost-ledger.mjs";
const trade=(more={})=>({status:"CLOSED",cost_model_status:"PARTIAL",
 shadow_stake_sol:0.1,entry_protocol_fee_rate:0.0125,entry_protocol_fee_sol:0.00125,
 exit_gross_proceeds_sol:0.11,exit_protocol_fee_sol:0.001375,
 net_pnl_sol:0.008625,...more});
test("curve fees are recorded, and are not subtracted a second time",()=>{
 const a=auditCostLedger([trade()]);
 assert.equal(a.reconciled_curve_trades,1);
 assert.ok(Math.abs(a.recorded_model.original_partial_pnl_sol-0.008625)<1e-12);
 const expected=0.008625-0.005*(0.1+0.11)-2*(.000005+.00005);
 assert.ok(Math.abs(a.hypothetical_route.after_extra_cost_pnl_sol-expected)<1e-12);
 assert.equal(a.recorded_model.buy_and_sell_curve_fee_already_in_pnl,true);
 assert.equal(a.traceable_costs_paid_onchain,false);
});
test("invalid fees and broken reconciliations are excluded, never counted zero",()=>{
 const r=auditCostLedger([trade(),trade({exit_protocol_fee_sol:0.1}),
   trade({exit_protocol_fee_sol:null})]);
 assert.equal(r.closed_count,3);
 assert.equal(r.reconciled_curve_trades,1);
 assert.equal(r.reconciliation_failed_trades,1);
 assert.equal(r.missing_component_trades,1);
});
test("zero closed means NULL totals, not zero profit",()=>{
 const r=auditCostLedger([]);
 assert.equal(r.reconciled_curve_trades,0);
 assert.equal(r.recorded_model.original_partial_pnl_sol,null);
 assert.equal(r.hypothetical_route.after_extra_cost_pnl_sol,null);
});
test("bad input rejects",()=>assert.throws(()=>auditCostLedger(null),TypeError));
