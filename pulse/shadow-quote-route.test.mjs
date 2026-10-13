import test from "node:test";
import assert from "node:assert/strict";
import {modelShadowCurveEntry} from "../supabase/functions/pulse-benchmark-feeds/quote-builder.mjs";
const raw={vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12};
const event=(r=raw)=>({provider:"pumpdev",signature:"one",wallet:"wallet",
 mint:"mint",receivedTsMs:1791800000000,raw:r});
test("size sensitivity uses same observed reserves and larger size increases impact",()=>{
 const entry=modelShadowCurveEntry(event());
 assert.ok(entry);
 assert.equal(entry.quote_method,"pump_curve_reserves_v1");
 assert.equal(entry.metadata.quote_route,"CURVE_SOL_OBSERVED");
 assert.equal(entry.metadata.price_model_status,"OBSERVED_RESERVES_ESTIMATE_NOT_EXECUTABLE");
 assert.equal(entry.cost_model_status,"PARTIAL");
 assert.equal(entry.metadata.size_sensitivity.no_independent_arrival_quote,true);
 const s=entry.metadata.size_sensitivity.scenarios;
 assert.deepEqual(s.map(x=>x.stake_sol),[0.01,0.05,0.1]);
 assert.ok(s.every(x=>x.status==="OBSERVED_CURVE_MODEL_ONLY"));
 assert.ok(s[0].price_impact_pct<s[1].price_impact_pct);
 assert.ok(s[1].price_impact_pct<s[2].price_impact_pct);
});
test("sizing refuses finite real liquidity lower than modeled output instead of synthetic fill",()=>{
 const entry=modelShadowCurveEntry(event({...raw,realTokenReserves:100000}));
 assert.equal(entry,null);
});
test("migrated pool or synthetic V3 cannot generate a curve-model SHADOW entry",()=>{
 for(const extra of [{source:"pumpswap"},{pool:"pumpswap"},{ix_name:"buy_v3"},
  {tokenDecimals:9},{complete:true}]){
  assert.equal(modelShadowCurveEntry(event({...raw,...extra})),null);
 }
});
test("legacy curve-compatible payload remains an observational model",()=>{
 const entry=modelShadowCurveEntry(event({...raw,quoteMint:"So11111111111111111111111111111111111111112",
  quoteTokenDecimals:9}));
 assert.ok(entry);
 assert.equal(entry.metadata.quote_route,"CURVE_SOL_OBSERVED");
 assert.equal(entry.metadata.network_priority_fees_included,false);
});

test("trade-level pool public key is rejected even when legacy curve reserves linger",()=>{
 assert.equal(modelShadowCurveEntry(event({...raw,
  pool:"8rCTQVdSi13HyZvUn74C6Ay3kRxe6zN3qRoxy2SYsDUm"})),null);
});
