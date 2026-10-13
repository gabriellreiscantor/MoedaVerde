// Read-only Jupiter routing proof. Two sequential estimates cannot prove execution.
export const WSOL="So11111111111111111111111111111111111111112";
export const STAKES=Object.freeze([0.01,0.05,0.1]);
export const COST_STRESS_LAMPORTS=110000n; // 0.00011 SOL hypothetical extra, not measured
export const validMint=m=>typeof m==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m)&&m!==WSOL;
const amount=x=>typeof x==="string"&&/^[1-9][0-9]*$/.test(x)?BigInt(x):null;
export function verifyRoute(x,inputMint,outputMint,expectedIn){
 if(!x||x.inputMint!==inputMint||x.outputMint!==outputMint||
  x.swapMode!=="ExactIn"||x.inAmount!==expectedIn)return null;
 const out=amount(x.outAmount),min=amount(x.otherAmountThreshold);
 const slot=x.contextSlot;
 if(out===null||min===null||min>out||
  !Number.isSafeInteger(slot)||slot<=0||
  !Array.isArray(x.routePlan)||x.routePlan.length===0||
  !x.routePlan.every(y=>typeof y?.swapInfo?.ammKey==="string"&&y.swapInfo.ammKey))
  return null;
 return {out:String(out),min:String(min),slot,legs:x.routePlan.length};
}
export function evaluatePair({mint,stakeSol,buy,sell,buyAt,sellAt}={}){
 const fail=status=>({status,approvedForTrading:false,fillVerified:false});
 if(!validMint(mint)||!STAKES.includes(stakeSol))return fail("INVALID_REQUEST");
 const stake=BigInt(Math.round(stakeSol*1e9));
 const a=verifyRoute(buy,WSOL,mint,String(stake));
 if(!a)return fail("BUY_QUOTE_INVALID");
 const b=verifyRoute(sell,mint,WSOL,a.out);
 if(!b)return fail("SELL_QUOTE_INVALID");
 const t0=Date.parse(buyAt||""),t1=Date.parse(sellAt||"");
 if(!Number.isFinite(t0)||!Number.isFinite(t1)||t1<t0||
    t1-t0>10000||Math.abs(a.slot-b.slot)>50)return fail("QUOTE_PAIR_NOT_COMPARABLE");
 const estimated=BigInt(b.out)-stake,stressed=estimated-COST_STRESS_LAMPORTS;
 const sol=v=>(Number(v)/1e9).toFixed(9);
 return {status:"SEQUENTIAL_INDICATIVE_QUOTES",approvedForTrading:false,
  fillVerified:false,costsComplete:false,sellAfterRealBuy:false,
  mint,stake_sol:stakeSol,buy_tokens_raw:a.out,buy_min_tokens_raw:a.min,
  sell_sol:sol(BigInt(b.out)),sell_min_sol:sol(BigInt(b.min)),
  roundtrip_difference_sol:sol(estimated),
  estimated_after_extra_cost_sol:sol(stressed),
  additional_cost_stress_sol:sol(COST_STRESS_LAMPORTS),
  buy_slot:a.slot,sell_slot:b.slot,quote_gap_ms:t1-t0,
  buy_route_legs:a.legs,sell_route_legs:b.legs,
  buy_at:new Date(t0).toISOString(),sell_at:new Date(t1).toISOString()};
}
