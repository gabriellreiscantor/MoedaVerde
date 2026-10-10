import test from "node:test";
import assert from "node:assert/strict";
import {WSOL,observedSolBuy} from "./scanner-sol-evidence.mjs";
test("verified WSOL amount",()=>assert.equal(observedSolBuy({quoteMint:WSOL,quoteTokenDecimals:9,quoteAmount:1.5}),1.5));
test("non SOL cannot be mislabeled SOL",()=>{
 assert.equal(observedSolBuy({quoteMint:"other",quoteAmount:20,solAmount:20}),null);
 assert.equal(observedSolBuy({solAmount:10}),null);
});
test("bad decimals or null or nonpositive amount rejected",()=>{
 assert.equal(observedSolBuy({quoteMint:WSOL,quoteTokenDecimals:6,quoteAmount:1}),null);
 assert.equal(observedSolBuy({quoteMint:WSOL,quoteAmount:0}),null);
 assert.equal(observedSolBuy({quoteMint:WSOL,quoteAmount:NaN}),null);
});
