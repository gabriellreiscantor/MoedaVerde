import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildV2CostResearch,V2_COST_RESEARCH_VERSION}
 from "../supabase/functions/pulse-independent-quote/v2-cost-research.mjs";
const quote={status:"V2_TWO_INDICATIVE_QUOTES",stake_sol:0.01,
  sell_sol_raw:"9727198",sell_min_sol_raw:"9630000",
  roundtrip_diff_lamports:"-272802"};
test("V2 ledger reflects quoted venue economics and lists missing costs",()=>{
 const x=buildV2CostResearch(quote);
 assert.equal(x.version,V2_COST_RESEARCH_VERSION);
 assert.equal(x.status,"PARTIAL");
 assert.equal(x.indicative_quote_roundtrip_difference_sol,"-0.000272802");
 assert.equal(x.scenarios[0].additional_cost_sol,"0.000010000");
 assert.equal(x.scenarios[0].quote_out_minus_stake_after_hypothesis_sol,"-0.000282802");
 assert.equal(x.scenarios[2].quote_out_minus_stake_after_hypothesis_sol,"-0.000382802");
 assert.equal(x.included_in_quoted_amounts.status,"REFLECTED_IN_QUOTE_NOT_ITEMIZED");
 assert.equal(x.external_costs.priority_fee.status,"MISSING");
 assert.equal(x.costsComplete,false);
 assert.equal(x.fillVerified,false);
 assert.equal(x.approvedForTrading,false);
});
test("positive V2 quote remains non-executable",()=>{
 const x=buildV2CostResearch({...quote,sell_sol_raw:"11100000",
   sell_min_sol_raw:"10900000",roundtrip_diff_lamports:"1100000"});
 assert.equal(x.status,"PARTIAL");
 assert.equal(x.approvedForTrading,false);
 assert.equal(x.executable,false);
 assert.equal(x.scenarios[1].min_sell_threshold_after_hypothesis_sol,"0.000870000");
});
test("missing or inconsistent prices fail closed",()=>{
 for(const q of [null,{status:"V2_HTTP_FAILURE"},{...quote,sell_sol_raw:"0"},
   {...quote,sell_min_sol_raw:"9800000"},{...quote,roundtrip_diff_lamports:"-999"},
   {...quote,stake_sol:5}]){
  const x=buildV2CostResearch(q);
  assert.equal(x.status,"BLOCKED");
  assert.equal(x.approvedForTrading,false);
 }
});
test("integration remains JWT-scoped quote-only without signing",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/import \{buildV2CostResearch,auditV2ExecutionReadiness\}/);
 assert.match(edge,/cost_study:study/);
 assert.match(edge,/const study=buildV2CostResearch\(roundtrip/);
 assert.match(edge,/auth\/v1\/user/);
 assert.doesNotMatch(edge,/sendRawTransaction\s*\(|signTransaction\s*\(/);
});
