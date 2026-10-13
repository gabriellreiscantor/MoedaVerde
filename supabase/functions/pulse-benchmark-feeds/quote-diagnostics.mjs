// Strict typed evidence for SOL-denominated PumpDev curve quotes.
// An alternative quote token or PumpSwap liquidity pool is NOT SOL bonding curve.
export const WSOL="So11111111111111111111111111111111111111112";
export const KNOWN_QUOTE_FAILURE_REASONS=Object.freeze([
  "UNSUPPORTED_QUOTE_MINT","UNSUPPORTED_QUOTE_DECIMALS","UNSUPPORTED_POOL_MODEL",
  "MISSING_VSOL","MISSING_VTOKENS","NONFINITE_VSOL","NONFINITE_VTOKENS",
  "NONPOSITIVE_VSOL","NONPOSITIVE_VTOKENS","INCONSISTENT_WSOL_RESERVES",
  "PUMPDEV_NOT_OBSERVED","CURVE_MODEL_REJECTED",
  "UNSUPPORTED_TOKEN_DECIMALS","POST_COMPLETE_ROUTE_UNVERIFIED",
  "SYNTHETIC_MIGRATION_UNVERIFIED"
]);
function field(raw,key,suffix){
 const value=raw?.[key];
 if(value===undefined||value===null||value==="")return {error:"MISSING_"+suffix};
 const v=Number(value);
 if(!Number.isFinite(v))return {error:"NONFINITE_"+suffix};
 if(v<=0)return {error:"NONPOSITIVE_"+suffix};
 return {value:v};
}
export function getQuoteReserveEvidence(event){
 if(event?.provider!=="pumpdev")return {status:"PUMPDEV_NOT_OBSERVED"};
 const raw=event?.raw;
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return {status:"MISSING_VSOL"};
 // The Pump.fun client may expose a pool/venue field without reserving
 // poolBaseReserves on every event. Never use SOL-curve pricing for such events.
 // Use event-time route fields; current coin metadata alone is not trade venue.
 const eventRoute=[raw.source,raw.venue,raw.market,raw.pool,event?.pool]
  .filter(v=>v!==undefined&&v!==null&&v!=="").map(v=>String(v).toLowerCase());
 const hasPoolEvidence=eventRoute.some(v=>/pumpswap|raydium|meteora|\bamm\b|swap_pool/.test(v))||
   // A pool public key on the individual trade is route evidence. Avoid
   // misclassifying it as the legacy bondingCurveKey address.
   (raw.pool!=null && String(raw.pool).trim()!=="" &&
    !["pump","pumpfun","bonding_curve","bondingcurve"].includes(String(raw.pool).toLowerCase()))||
   raw.canonicalPool!=null||raw.poolBaseReserves!==undefined||
   raw.poolQuoteReserves!==undefined||raw.poolEffectiveQuoteReserves!==undefined||
   raw.virtualQuoteReserves!==undefined;
 if(hasPoolEvidence)return {status:"UNSUPPORTED_POOL_MODEL"};
 // Completing V3 buys can contain a curve leg AND a synthetic pool leg.
 // A single constant-product curve quote may be false for the combined buy.
 const instruction=String(raw.ix_name??raw.ixName??raw.instruction??"").toLowerCase();
 const eventType=String(raw.eventType??raw.event_type??"").toLowerCase();
 if(["buy_v3","buy_exact_quote_in_v3","multi_hop_swap"].includes(instruction)||
    /postcompletebuy|completeevent/.test(eventType)||
    raw.post_complete_base_out!=null||raw.postCompleteBaseOut!=null)
   return {status:"SYNTHETIC_MIGRATION_UNVERIFIED"};
 if(raw.complete===true||raw.curveComplete===true||
    raw.isBondingCurveComplete===true||raw.realTokenReserves===0||
    raw.realTokenReserves==="0")
   return {status:"POST_COMPLETE_ROUTE_UNVERIFIED"};
 // This model explicitly assumes a 6-decimal coin. Explicit conflicting
 // evidence is a refusal, never silently normalized to 6 decimals.
 for(const decimals of [raw.tokenDecimals,raw.baseTokenDecimals]){
  if(decimals!==undefined&&decimals!==null&&
     (!Number.isInteger(Number(decimals))||Number(decimals)!==6))
   return {status:"UNSUPPORTED_TOKEN_DECIMALS"};
 }
 const quoteMint=raw.quoteMint==null?"":String(raw.quoteMint);
 if(quoteMint && quoteMint!==WSOL)return {status:"UNSUPPORTED_QUOTE_MINT"};
 if(raw.quoteTokenDecimals!==undefined&&raw.quoteTokenDecimals!==null&&
    Number(raw.quoteTokenDecimals)!==9)return {status:"UNSUPPORTED_QUOTE_DECIMALS"};
 const tokens=field(raw,"vTokensInBondingCurve","VTOKENS");
 if(tokens.error)return {status:tokens.error};
 const vSol=field(raw,"vSolInBondingCurve","VSOL");
 const hasAlias=raw.vQuoteInBondingCurve!==undefined&&raw.vQuoteInBondingCurve!==null&&
    raw.vQuoteInBondingCurve!=="";
 if(vSol.value!==undefined){
   // A WSOL-denominated alias present alongside SOL must agree exactly.
   if(quoteMint===WSOL && hasAlias){
     const alias=field(raw,"vQuoteInBondingCurve","VSOL");
     if(alias.error||Math.abs(alias.value-vSol.value)>0)
       return {status:"INCONSISTENT_WSOL_RESERVES"};
   }
   return {status:"VALID_RESERVES",vSolRaw:vSol.value,
     vTokensRaw:tokens.value,reserveSource:"VSOL_FIELD"};
 }
 // Recover only from a directly observed reserve field denominated in WSOL,
 // with explicitly verified mint AND 9 decimals on this same trade event.
 if(vSol.error==="MISSING_VSOL" && hasAlias && quoteMint===WSOL &&
   Number(raw.quoteTokenDecimals)===9){
   const alias=field(raw,"vQuoteInBondingCurve","VSOL");
   if(alias.error)return {status:alias.error};
   return {status:"VALID_RESERVES",vSolRaw:alias.value,
     vTokensRaw:tokens.value,reserveSource:"VQUOTE_WSOL_VERIFIED"};
 }
 return {status:vSol.error||"MISSING_VSOL"};
}
export function classifyPumpdevQuote(event){
 return getQuoteReserveEvidence(event).status;
}
export function missingQuoteReasonCounts(passSignals,quotedSignatures,failedReasons,pumpdevSignatures){
 if(!Array.isArray(passSignals)||!(quotedSignatures instanceof Set)||
  !(failedReasons instanceof Map)||!(pumpdevSignatures instanceof Set))
  throw new TypeError("Invalid SHADOW quote inputs");
 const counts=Object.fromEntries(KNOWN_QUOTE_FAILURE_REASONS.map(x=>[x,0]));
 const visited=new Set();
 for(const signal of passSignals){
   const signature=String(signal?.signature||"");
   if(!signature||visited.has(signature)||quotedSignatures.has(signature))continue;
   visited.add(signature);
   const reason=failedReasons.get(signature)||
     (pumpdevSignatures.has(signature)?"CURVE_MODEL_REJECTED":"PUMPDEV_NOT_OBSERVED");
   counts[KNOWN_QUOTE_FAILURE_REASONS.includes(reason)?reason:"CURVE_MODEL_REJECTED"]++;
 }
 return counts;
}
