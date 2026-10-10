import test from "node:test";
import assert from "node:assert/strict";
import {WSOL,getQuoteReserveEvidence,classifyPumpdevQuote,missingQuoteReasonCounts} from "./quote-diagnostics.mjs";
import {modelShadowCurveEntry} from "./quote-builder.mjs";
import {decideShadowCopy} from "./shadow-entry-gate.mjs";
const token="OtherTokenMint111111111111111111111111111";
function ev(raw,provider="pumpdev"){return {provider,signature:"sig-1",wallet:"B1",mint:"TOKEN",receivedTsMs:1791600000000,raw};}
const reserves={vSolInBondingCurve:34331047092,vTokensInBondingCurve:937635252331603,quoteMint:WSOL,
 quoteTokenDecimals:9,vQuoteInBondingCurve:34331047092};
test("B PASS -> evidence -> finite persisted-model entry, no actual order",()=>{
 const gate=decideShadowCopy({side:"BUY",category:"B",mintAlreadyReserved:false,reservedMintCount:0});
 assert.equal(gate.decision,"PASS");
 const entry=modelShadowCurveEntry(ev(reserves),1);
 assert.equal(entry.status,"OPEN");assert.equal(entry.cost_model_status,"PARTIAL");
 assert.equal(entry.metadata.shadow_only,true);
 assert.equal(entry.metadata.reserve_evidence_source,"VSOL_FIELD");
 assert.ok(entry.entry_tokens>0&&entry.entry_protocol_fee_sol>0);
 assert.equal(entry.entry_protocol_fee_sol,entry.shadow_stake_sol*entry.entry_protocol_fee_rate);
});
test("C observe-only cannot enter, and bad quote cannot enter even with PASS B",()=>{
 assert.equal(decideShadowCopy({side:"BUY",category:"C",mintAlreadyReserved:false,reservedMintCount:0}).decision,"SKIP");
 const alt={...reserves,quoteMint:token,quoteTokenDecimals:6,vSolInBondingCurve:undefined,
   vQuoteInBondingCurve:34233772};
 assert.equal(classifyPumpdevQuote(ev(alt)),"UNSUPPORTED_QUOTE_MINT");
 assert.equal(modelShadowCurveEntry(ev(alt)),null);
});
test("PumpSwap pool cannot be misinterpreted as SOL curve",()=>{
 assert.equal(classifyPumpdevQuote(ev({...reserves,source:"pumpswap",poolBaseReserves:1000})),"UNSUPPORTED_POOL_MODEL");
 assert.equal(modelShadowCurveEntry(ev({...reserves,source:"pumpswap"})),null);
});
test("WSOL alias allowed only if quote mint and decimals are explicitly verified",()=>{
 const alias={...reserves,vSolInBondingCurve:undefined};
 const x=getQuoteReserveEvidence(ev(alias));
 assert.equal(x.status,"VALID_RESERVES");assert.equal(x.reserveSource,"VQUOTE_WSOL_VERIFIED");
 const entry=modelShadowCurveEntry(ev(alias),1);
 assert.equal(entry.entry_vsol_raw,34331047092);
 assert.equal(entry.metadata.reserve_evidence_source,"VQUOTE_WSOL_VERIFIED");
 assert.equal(modelShadowCurveEntry(ev({...alias,quoteMint:undefined})),null);
 assert.equal(modelShadowCurveEntry(ev({...alias,quoteTokenDecimals:undefined})),null);
 assert.equal(modelShadowCurveEntry(ev({...alias,quoteTokenDecimals:6})),null);
});
test("conflicting aliases and invalid reserves never become prices",()=>{
 assert.equal(classifyPumpdevQuote(ev({...reserves,vQuoteInBondingCurve:34331047093})),"INCONSISTENT_WSOL_RESERVES");
 assert.equal(modelShadowCurveEntry(ev({...reserves,vQuoteInBondingCurve:34331047093})),null);
 assert.equal(classifyPumpdevQuote(ev({...reserves,vSolInBondingCurve:0})),"NONPOSITIVE_VSOL");
 assert.equal(classifyPumpdevQuote(ev({...reserves,vTokensInBondingCurve:null})),"MISSING_VTOKENS");
});
test("non-SOL alias not accepted even with positive numeric quote reserve",()=>{
 assert.equal(modelShadowCurveEntry(ev({quoteMint:token,quoteTokenDecimals:6,
   vQuoteInBondingCurve:34233772,vTokensInBondingCurve:6e14})),null);
});
test("classified missing quote counts remain exact and no synthetic PASS",()=>{
 const r=missingQuoteReasonCounts([{signature:"1"},{signature:"2"}],new Set(["1"]),
   new Map([["2","UNSUPPORTED_QUOTE_MINT"]]),new Set(["1","2"]));
 assert.equal(r.UNSUPPORTED_QUOTE_MINT,1);
 assert.equal(Object.values(r).reduce((x,y)=>x+y,0),1);
});
