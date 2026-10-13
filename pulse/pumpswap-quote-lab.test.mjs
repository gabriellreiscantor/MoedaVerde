import test from "node:test";
import assert from "node:assert/strict";
import {buildPumpSwapQuoteLab,modelPumpSwapObservedPool} from "./pumpswap-quote-lab.mjs";
const data={source:"pumpswap",pool:"POOL_A",baseMint:"MINT_A",
 quoteMint:"So11111111111111111111111111111111111111112",
 quoteTokenDecimals:9,isCanonicalPool:true,
 poolBaseReserves:"460948765787431",poolBaseReservesUi:"460948765.787431",
 poolQuoteReserves:"5388630023",poolQuoteReservesUi:"5.388630023",
 virtualQuoteReserves:"-211867443",
 poolEffectiveQuoteReserves:"5176762580",poolEffectiveQuoteReservesUi:"5.17676258"};
const row=(patch={})=>({mint:"MINT_A",pool:"POOL_A",
 received_ts:"2026-10-12T18:00:00Z",raw_metadata:{...data,...patch}});
test("real observed PumpDev sample: signed negative virtual reduces quote reserves exactly",()=>{
 const x=modelPumpSwapObservedPool(row());
 assert.equal(x.status,"OBSERVED_POOL_MODEL_ONLY");
 assert.equal(x.effective_quote_reserves_sol,"5.17676258");
 assert.equal(x.virtual_quote_reserves_raw,"-211867443");
 assert.equal(x.independent_arrival_quote,false);
 assert.ok(x.scenarios.every(s=>s.status==="OBSERVED_POOL_MATH_STRESS_ONLY"));
 assert.ok(x.scenarios[0].entry_cost_vs_spot_pct<x.scenarios[2].entry_cost_vs_spot_pct);
});
test("a positive virtual quote is correctly added; zero is also supported",()=>{
 for(const v of ["0","100000000"]){
  const eff=5388630023n+BigInt(v);
  const raw={...data,virtualQuoteReserves:v,
   poolEffectiveQuoteReserves:String(eff),
   poolEffectiveQuoteReservesUi:(Number(eff)/1e9).toString()};
  assert.equal(modelPumpSwapObservedPool(row(raw)).status,"OBSERVED_POOL_MODEL_ONLY");
 }
});
test("tiny pool refuses 0.01 SOL rather than inventing liquid buy",()=>{
 const x=modelPumpSwapObservedPool(row({
 poolQuoteReserves:"16506877",poolQuoteReservesUi:"0.016506877",
 virtualQuoteReserves:"-594197",
 poolEffectiveQuoteReserves:"15912680",poolEffectiveQuoteReservesUi:"0.01591268"}));
 assert.ok(x.scenarios.every(s=>s.status==="STAKE_OVER_TEN_PERCENT_OF_EFFECTIVE_QUOTE"));
});
test("wrong quote, incorrect decimals, identity, unsafe raw number or fee arithmetic fail closed",()=>{
 const bad=[
  [row({quoteMint:"USDC"}),"OTHER_QUOTE_UNSUPPORTED"],
  [row({quoteTokenDecimals:6}),"OTHER_QUOTE_UNSUPPORTED"],
  [row({isCanonicalPool:false}),"CANONICAL_POOL_NOT_VERIFIED"],
  [row({baseMint:"OTHER"}),"POOL_OR_MINT_MISMATCH"],
  [row({pool:"OTHER"}),"POOL_OR_MINT_MISMATCH"],
  [row({baseTokenDecimals:9}),"UNSUPPORTED_BASE_DECIMALS"],
  [row({poolBaseReserves:Number.MAX_SAFE_INTEGER+2}),"MISSING_OR_INVALID_RAW_RESERVES"],
  [row({virtualQuoteReserves:"-6000000000",poolEffectiveQuoteReserves:"0"}),"MISSING_OR_INVALID_RAW_RESERVES"],
  [row({virtualQuoteReserves:"-211867444"}),"EFFECTIVE_QUOTE_RESERVE_MISMATCH"],
  [row({poolQuoteReservesUi:"99"}),"RAW_UI_UNITS_MISMATCH"],
 ];
 for(const [input,reason] of bad)assert.equal(modelPumpSwapObservedPool(input).reason,reason);
});
test("pool samples are deduped latest-first, no fabricated trades or profit",()=>{
 const samples=[row(),row(),{...row(),pool:"POOL_B",raw_metadata:{...data,pool:"POOL_B",isCanonicalPool:false}}];
 const a=buildPumpSwapQuoteLab(samples);
 assert.equal(a.status,"RESEARCH_ONLY");
 assert.equal(a.total,3);
 assert.equal(a.distinct_pools,2);
 assert.equal(a.supported,1);
 assert.equal(a.rejected,1);
 assert.equal(a.orders_sent,false);
 assert.equal(a.profit_measured,false);
 assert.equal(buildPumpSwapQuoteLab(null).status,"DATA_UNAVAILABLE");
});
test("dashboard has authenticated read-only PumpSwap model and never sends transactions",()=>{
 const fs=await import("node:fs");
 const js=fs.readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=fs.readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(js,/buildPumpSwapQuoteLab/);
 assert.match(js,/raw_metadata->>source/);
 assert.match(html,/id="pumpSwapQuoteRows"/);
 assert.match(html,/id="pumpSwapQuoteBtn"/);
 assert.doesNotMatch(js,/sendTransaction\s*\(/);
});
