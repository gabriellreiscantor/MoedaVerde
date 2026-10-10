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
