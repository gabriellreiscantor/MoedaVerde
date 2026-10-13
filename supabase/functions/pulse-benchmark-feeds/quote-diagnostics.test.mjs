import test from "node:test";
import assert from "node:assert/strict";
import {classifyPumpdevQuote,missingQuoteReasonCounts} from "./quote-diagnostics.mjs";
function event(raw,provider="pumpdev"){return {provider,raw};}
test("real observed missing SOL reserves are diagnosed, not fabricated",()=>{
 assert.equal(classifyPumpdevQuote(event({vTokensInBondingCurve:949543198059299})),"MISSING_VSOL");
});
test("missing, nonfinite and nonpositive tokens/sol are rejected separately",()=>{
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:30e9})),"MISSING_VTOKENS");
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:"NaN",vTokensInBondingCurve:1e12})),"NONFINITE_VSOL");
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:30e9,vTokensInBondingCurve:0})),"NONPOSITIVE_VTOKENS");
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:0,vTokensInBondingCurve:1e12})),"NONPOSITIVE_VSOL");
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12})),"VALID_RESERVES");
});
test("never use PumpPortal quotes as proof of pump curve reserves",()=>{
 assert.equal(classifyPumpdevQuote(event({vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12},"pumpportal")),"PUMPDEV_NOT_OBSERVED");
});
test("quote failures aggregate only PASS not yet quoted, no duplication",()=>{
 const passes=[{signature:"a"},{signature:"b"},{signature:"c"},{signature:"c"}];
 const r=missingQuoteReasonCounts(passes,new Set(["a"]),new Map([["b","MISSING_VSOL"]]),new Set(["a","b"]));
 assert.equal(r.MISSING_VSOL,1);
 assert.equal(r.PUMPDEV_NOT_OBSERVED,1);
 assert.equal(Object.values(r).reduce((a,b)=>a+b,0),2);
});
test("invalid staged model gets a deterministic, honest fallback",()=>{
 const r=missingQuoteReasonCounts([{signature:"a"}],new Set(),new Map(),new Set(["a"]));
 assert.equal(r.CURVE_MODEL_REJECTED,1);
});
test("reject invalid input and never disclose source raw events in diagnostics",()=>{
 assert.throws(()=>missingQuoteReasonCounts([],[],new Map(),new Set()),TypeError);
 const r=missingQuoteReasonCounts([{signature:"A"}],new Set(),new Map([["A","RANDOM_UNTRUSTED"]]),new Set(["A"]));
 assert.equal(r.CURVE_MODEL_REJECTED,1);
 assert.equal(JSON.stringify(r).includes("RANDOM_UNTRUSTED"),false);
});

test("pool route evidence cannot be mistaken for SOL bonding curve",()=>{
 const curve={vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12};
 for(const bad of [
  {pool:"pumpswap"}, {canonicalPool:"PoolAddress"},
  {poolEffectiveQuoteReserves:30e9},{virtualQuoteReserves:-200},
  {source:"raydium"}, {venue:"meteora"},{poolBaseReserves:1000}
 ]){
  assert.equal(classifyPumpdevQuote(event({...curve,...bad})),"UNSUPPORTED_POOL_MODEL");
 }
 // Current token metadata is not event-time venue: don't reject a historical
 // curve trade solely because coin later graduated.
 assert.equal(classifyPumpdevQuote(event({...curve,pump_swap_pool:"latest-token-metadata"})),"VALID_RESERVES");
});
test("synthetic migration/V3 and completed curve are never quoted as plain curve",()=>{
 const curve={vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12};
 for(const bad of [{ix_name:"buy_v3"},{ixName:"buy_exact_quote_in_v3"},
  {instruction:"multi_hop_swap"},{eventType:"PostCompleteBuyEvent"},
  {postCompleteBaseOut:1}]){
  assert.equal(classifyPumpdevQuote(event({...curve,...bad})),"SYNTHETIC_MIGRATION_UNVERIFIED");
 }
 for(const bad of [{complete:true},{curveComplete:true},{realTokenReserves:0}]){
  assert.equal(classifyPumpdevQuote(event({...curve,...bad})),"POST_COMPLETE_ROUTE_UNVERIFIED");
 }
});
test("explicit non-six-decimal base token is excluded from old curve formula",()=>{
 const curve={vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12};
 assert.equal(classifyPumpdevQuote(event({...curve,tokenDecimals:9})),"UNSUPPORTED_TOKEN_DECIMALS");
 assert.equal(classifyPumpdevQuote(event({...curve,baseTokenDecimals:"invalid"})),"UNSUPPORTED_TOKEN_DECIMALS");
 assert.equal(classifyPumpdevQuote(event({...curve,baseTokenDecimals:6})),"VALID_RESERVES");
});
test("new quote failure reasons remain countable without making synthetic trades",()=>{
 const pass=[{signature:"a"},{signature:"b"}];
 const reasons=new Map([["a","SYNTHETIC_MIGRATION_UNVERIFIED"],["b","UNSUPPORTED_TOKEN_DECIMALS"]]);
 const counted=missingQuoteReasonCounts(pass,new Set(),reasons,new Set(["a","b"]));
 assert.equal(counted.SYNTHETIC_MIGRATION_UNVERIFIED,1);
 assert.equal(counted.UNSUPPORTED_TOKEN_DECIMALS,1);
});

test("pool public key alone is treated as event-time venue, never a plain curve quote",()=>{
 const raw={vSolInBondingCurve:30e9,vTokensInBondingCurve:1e12};
 assert.equal(classifyPumpdevQuote(event({...raw,pool:"8rCTQVdSi13HyZvUn74C6Ay3kRxe6zN3qRoxy2SYsDUm"})),"UNSUPPORTED_POOL_MODEL");
 assert.equal(classifyPumpdevQuote(event({...raw,pool:"pump"})),"VALID_RESERVES");
 assert.equal(classifyPumpdevQuote(event({...raw,venue:"amm"})),"UNSUPPORTED_POOL_MODEL");
});
