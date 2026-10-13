// Read-only Jupiter routing proof. Two sequential estimates cannot prove execution.
export const WSOL="So11111111111111111111111111111111111111112";
export const STAKES=Object.freeze([0.01,0.05,0.1]);
export const COST_STRESS_LAMPORTS=110000n; // 0.00011 SOL hypothetical extra, not measured
export const SLIPPAGE_BPS=100; // strict quote response setting
export const COST_STRESS_CASES=Object.freeze([110000n,1000000n,2000000n]);
export const validMint=m=>typeof m==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m)&&m!==WSOL;
const amount=x=>typeof x==="string"&&/^[1-9][0-9]*$/.test(x)?BigInt(x):null;
export function verifyRoute(x,inputMint,outputMint,expectedIn){
 if(!x||x.inputMint!==inputMint||x.outputMint!==outputMint||
  x.swapMode!=="ExactIn"||x.inAmount!==expectedIn||x.slippageBps!==SLIPPAGE_BPS)return null;
 const out=amount(x.outAmount),min=amount(x.otherAmountThreshold);
 const slot=x.contextSlot;
 if(out===null||min===null||min>out||
  !Number.isSafeInteger(slot)||slot<=0||
  !Array.isArray(x.routePlan)||x.routePlan.length===0||
  !x.routePlan.every(y=>typeof y?.swapInfo?.ammKey==="string"&&y.swapInfo.ammKey))
  return null;
 return {out:String(out),min:String(min),slot,legs:x.routePlan.length};
}
export function evaluatePair({mint,stakeSol,buy,sell,sellMinBuy,buyAt,sellAt,sellMinBuyAt}={}){
 const fail=status=>({status,approvedForTrading:false,fillVerified:false});
 if(!validMint(mint)||!STAKES.includes(stakeSol))return fail("INVALID_REQUEST");
 const stake=BigInt(Math.round(stakeSol*1e9));
 const a=verifyRoute(buy,WSOL,mint,String(stake));
 if(!a)return fail("BUY_QUOTE_INVALID");
 if(a.min===a.out)return fail("BUY_THRESHOLD_UNINFORMATIVE");
 const b=verifyRoute(sell,mint,WSOL,a.out);
 if(!b)return fail("SELL_QUOTE_INVALID");
 const c=verifyRoute(sellMinBuy,mint,WSOL,a.min);
 if(!c)return fail("SELL_MIN_BUY_QUOTE_INVALID");
 const t0=Date.parse(buyAt||""),t1=Date.parse(sellAt||""),t2=Date.parse(sellMinBuyAt||"");
 if(!Number.isFinite(t0)||!Number.isFinite(t1)||!Number.isFinite(t2)||
    t1<t0||t2<t1||t2-t0>5000||
    Math.max(a.slot,b.slot,c.slot)-Math.min(a.slot,b.slot,c.slot)>20)
   return fail("QUOTE_TRIPLE_NOT_COMPARABLE");
 const estimated=BigInt(b.out)-stake,stressed=estimated-COST_STRESS_LAMPORTS;
 // Hypothetical buy at its quoted minimum-output threshold, then a NEW sell quote.
 // Not a guarantee, not a confirmed buy, and not an executable sell after a fill.
 const floorRequote=BigInt(c.out)-stake;
 const bothSlippageThresholds=BigInt(c.min)-stake;
 // c.min is the second SELL quote's indicated threshold, not an enforceable
 // end-to-end guaranteed return. This is another stress assumption only.
 const sol=v=>(Number(v)/1e9).toFixed(9);
 const stressScenarios=COST_STRESS_CASES.map(extra=>({
  additional_cost_sol:sol(extra),
  normal_after_cost_sol:sol(estimated-extra),
  minimum_buy_after_cost_sol:sol(floorRequote-extra),
  two_leg_thresholds_after_cost_sol:sol(bothSlippageThresholds-extra),
  both_thresholds_still_positive:bothSlippageThresholds>extra,
  normal_still_positive:estimated>extra,
  minimum_buy_still_positive:floorRequote>extra
 }));
 return {status:"THREE_SEQUENTIAL_INDICATIVE_QUOTES",approvedForTrading:false,
  fillVerified:false,costsComplete:false,sellAfterRealBuy:false,
  mint,stake_sol:stakeSol,buy_tokens_raw:a.out,buy_min_tokens_raw:a.min,
  sell_sol:sol(BigInt(b.out)),sell_min_sol:sol(BigInt(b.min)),
  roundtrip_difference_sol:sol(estimated),
  minimum_buy_requoted_sell_sol:sol(BigInt(c.out)),
  minimum_buy_requoted_sell_min_sol:sol(BigInt(c.min)),
  minimum_buy_requoted_difference_sol:sol(floorRequote),
  two_leg_slippage_thresholds_difference_sol:sol(bothSlippageThresholds),
  minimum_buy_requoted_after_extra_cost_sol:sol(floorRequote-COST_STRESS_LAMPORTS),
  stress_scenarios:stressScenarios,
  estimate_is_not_executable_fill:true,
  estimated_after_extra_cost_sol:sol(stressed),
  additional_cost_stress_sol:sol(COST_STRESS_LAMPORTS),
  buy_slot:a.slot,sell_slot:b.slot,sell_min_buy_slot:c.slot,quote_gap_ms:t2-t0,
  buy_route_legs:a.legs,sell_route_legs:b.legs,sell_min_buy_route_legs:c.legs,
  buy_at:new Date(t0).toISOString(),sell_at:new Date(t1).toISOString(),
  sell_min_buy_at:new Date(t2).toISOString()};
}

// Validate a real Jupiter BUY quote independently from any simulated SELL.
// Token amounts are RAW atomic units because token decimals have not been
// independently validated. This is not a fill, permission, or trade signal.
export function evaluateBuyOnly({mint,stakeSol,route,quotedAt,receivedEventAt,nowMs}={}){
 const fail=status=>({status,approvedForTrading:false,fillVerified:false,
   executable:false,actionable_signal:false});
 if(!validMint(mint)||!STAKES.includes(stakeSol))return fail("INVALID_BUY_REQUEST");
 const stakeRaw=String(Math.round(stakeSol*1e9));
 const verified=verifyRoute(route,WSOL,mint,stakeRaw);
 if(!verified)return fail("BUY_ROUTE_UNVERIFIED");
 const qt=Date.parse(quotedAt||""),event=Date.parse(receivedEventAt||"");
 if(!Number.isFinite(qt)||!Number.isSafeInteger(nowMs)||nowMs<qt||nowMs-qt>5000)
  return fail("BUY_QUOTE_STALE");
 if(!Number.isFinite(event)||event>nowMs+2000)
  return fail("BUY_SOURCE_TIMESTAMP_UNTRUSTED");
 const impact=Number(route.priceImpactPct);
 return {status:"LIVE_INDICATIVE_BUY_ROUTE_ONLY",
  approvedForTrading:false,fillVerified:false,executable:false,
  actionable_signal:false,costsComplete:false,trade_executed:false,
  mint,stake_sol:stakeSol,stake_lamports:stakeRaw,
  expected_token_raw:verified.out,min_token_raw:verified.min,
  slippage_bps:SLIPPAGE_BPS,context_slot:verified.slot,route_legs:verified.legs,
  price_impact_pct:Number.isFinite(impact)&&impact>=0&&impact<=100?impact:null,
  quote_at:new Date(qt).toISOString(),quote_age_on_response_ms:nowMs-qt,
  source_buy_observed_at:new Date(event).toISOString(),
  source_event_age_ms:nowMs-event,
  historical_buy_only:nowMs-event>120000,
  fee_scope:"VENUE_INCLUDED_IN_AGGREGATOR_ROUTE_NETWORK_FEES_NOT_MEASURED",
  note:"Current indicative Jupiter Metis V1 quote for an observed historical wallet BUY; not the big player's achieved fill, token decimals, or a guaranteed executable trade."};
}
