import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {WSOL,validMint,verifyRoute,evaluatePair} from "../supabase/functions/pulse-independent-quote/quote-guard.mjs";
const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
const make=(i,o,n,p,slot)=>({inputMint:i,outputMint:o,inAmount:n,outAmount:p,
 otherAmountThreshold:String(BigInt(p)*99n/100n),swapMode:"ExactIn",contextSlot:slot,routePlan:[{swapInfo:{ammKey:"pool"}}]});
const buy=make(WSOL,mint,"10000000","200000000",1000),sell=make(mint,WSOL,"200000000","9500000",1001);
const common={mint,stakeSol:0.01,buy,sell,buyAt:"2026-10-12T19:00:00Z",sellAt:"2026-10-12T19:00:01Z"};
test("two independent directional quotes show an indicative roundtrip, never fill",()=>{
 const x=evaluatePair(common);
 assert.equal(x.status,"SEQUENTIAL_INDICATIVE_QUOTES");
 assert.equal(x.roundtrip_difference_sol,"-0.000500000");
 assert.equal(x.estimated_after_extra_cost_sol,"-0.000610000");
 assert.equal(x.sell_min_sol,"0.009405000");
 assert.equal(x.fillVerified,false);
 assert.equal(x.approvedForTrading,false);
});
test("reject malformed, unscoped and missing route quotes, no invented PnL",()=>{
 assert.equal(verifyRoute({...buy,routePlan:[]},WSOL,mint,"10000000"),null);
 assert.equal(verifyRoute({...buy,otherAmountThreshold:"9999999999"},WSOL,mint,"10000000"),null);
 assert.equal(evaluatePair({...common,buy:{...buy,contextSlot:0}}).status,"BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sell:null}).status,"SELL_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sell:{...sell,contextSlot:5000}}).status,"QUOTE_PAIR_NOT_COMPARABLE");
 assert.equal(evaluatePair({...common,sellAt:"2026-10-12T19:00:15Z"}).status,"QUOTE_PAIR_NOT_COMPARABLE");
 assert.equal(evaluatePair({...common,stakeSol:5}).status,"INVALID_REQUEST");
 assert.equal(validMint(mint),true);
 assert.equal(validMint(WSOL),false);
});
test("backend uses validated JWT/RLS and provider key only in secret env; no trades",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/auth\/v1\/user/);
 assert.match(edge,/user_id:"eq\."\+user\.id/);
 assert.match(edge,/JUPITER_API_KEY/);
 assert.match(edge,/api\.jup\.ag\/swap\/v1\/quote/);
 assert.doesNotMatch(edge,/signTransaction\(|sendTransaction\(|sendRawTransaction\(|swap-instructions/);
});
