import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildV2TxRoundtripAudit,validateProspectiveMinimumBuyOutput}
 from "../supabase/functions/pulse-independent-quote/v2-tx-roundtrip-audit.mjs";
const now=Date.parse("2026-10-14T00:53:15.000Z");
const out="6000000000",stake="10000000";
const buy={
 status:"UNSIGNED_TRANSACTION_RESEARCH_ONLY",
 quote_out_raw:out,
 rpc_fee_for_message:{status:"RPC_FEE_ESTIMATED_FOR_THIS_MESSAGE",lamports:"6162"},
 rpc_simulation:{status:"SIMULATED_WITHOUT_RPC_ERROR",compute_units_consumed:116326}
};
const sell={status:"V2_QUOTE_INDICATIVE",in_raw:out,out_raw:"9800000",
 min_out_raw:"9740000",router:"metis",slippage_bps:50};
const args={buyPreview:buy,buyOrderAmountRaw:stake,
 buyExpectedTokensRaw:out,sellQuote:sell,
 buyPreviewAt:"2026-10-14T00:53:10.000Z",
 sellAt:"2026-10-14T00:53:12.000Z",
 nowMs:now};
test("RPC-estimated BUY fee is separated from unmeasured SELL fee",()=>{
 const a=buildV2TxRoundtripAudit(args);
 assert.equal(a.status,"PARTIAL_BUY_SIMULATED_SELL_INDICATIVE");
 assert.equal(a.buy.estimated_message_fee_lamports,"6162");
 assert.equal(a.buy.estimated_message_fee_sol,"0.000006162");
 assert.equal(a.indicative_spread.before_external_fees_sol,"-0.000200000");
 assert.equal(a.indicative_spread.after_estimated_buy_message_fee_sol,"-0.000206162");
 assert.equal(a.indicative_spread.after_buy_fee_and_hypothetical_exit_base_sol,"-0.000211162");
 assert.equal(a.indicative_spread.assumption_status,"NOT_OBSERVED_NOT_GUARANTEED");
 assert.equal(a.costsComplete,false);
 assert.equal(a.executable,false);
 assert.equal(a.trade_executed,false);
});
test("Minimum buy output is optional and separately quoted, never invented",()=>{
 assert.equal(validateProspectiveMinimumBuyOutput("5900000000",out),"5900000000");
 assert.equal(validateProspectiveMinimumBuyOutput(out,out),null);
 assert.equal(validateProspectiveMinimumBuyOutput("0",out),null);
 assert.equal(validateProspectiveMinimumBuyOutput("6000000001",out),null);
 const min={status:"V2_QUOTE_INDICATIVE",in_raw:"5900000000",
  out_raw:"9600000",min_out_raw:"9520000",router:"metis",slippage_bps:50};
 const a=buildV2TxRoundtripAudit({...args,buyMinTokensRaw:"5900000000",
  sellMinQuote:min,sellMinAt:"2026-10-14T00:53:13.000Z"});
 assert.equal(a.coverage,"EXPECTED_AND_MINIMUM_BUY_QUOTES");
 assert.equal(a.hypothetical_exit.min_buy_exit_expected_sol,"0.009600000");
 const b=buildV2TxRoundtripAudit({...args,buyMinTokensRaw:"5900000000"});
 assert.equal(b.coverage,"MINIMUM_BUY_EXIT_NOT_VERIFIED");
 assert.equal(b.hypothetical_exit.min_buy_exit_expected_sol,null);
});
test("Stale/mismatched SELL or failed BUY simulation BLOCKS audit",()=>{
 for(const opts of [
  {...args,buyPreview:{...buy,rpc_simulation:{status:"SIMULATED_WITH_RPC_ERROR"}}},
  {...args,buyPreview:{...buy,quote_out_raw:"999"}},
  {...args,sellQuote:{...sell,in_raw:"123"}},
  {...args,nowMs:now+30000},
  {...args,sellAt:"2026-10-14T00:52:52.000Z"},
  {...args,buyPreview:{...buy,rpc_fee_for_message:{status:"NOT_AVAILABLE",lamports:null}}}
 ]){
  const a=buildV2TxRoundtripAudit(opts);
  assert.equal(a.status,"BLOCKED");
  assert.equal(a.costsComplete,false);
  assert.equal(a.executable,false);
 }
});
test("No signing, transaction broadcast, or sell transaction assembly in audit",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const marker=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(marker,/buildV2TxRoundtripAudit/);
 assert.match(marker,/quoteV2\(key,mint,WSOL,classified.quote_out_raw\)/);
 assert.match(marker,/roundtrip_cost_audit:roundtripCostAudit/);
 assert.doesNotMatch(marker,/sendRawTransaction\(|sendTransaction\(|\.sign\(|\/execute/);
 assert.match(ui,/CUSTO TOTAL E P\/L EXECUTÁVEL: NÃO VALIDADOS/);
 assert.match(ui,/r\.roundtrip_cost_audit/);
});
