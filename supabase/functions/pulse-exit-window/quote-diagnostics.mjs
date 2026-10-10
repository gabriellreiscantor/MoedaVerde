// Strict typed evidence for SOL-denominated PumpDev curve quotes.
// An alternative quote token or PumpSwap liquidity pool is NOT SOL bonding curve.
export const WSOL="So11111111111111111111111111111111111111112";
export const KNOWN_QUOTE_FAILURE_REASONS=Object.freeze([
  "UNSUPPORTED_QUOTE_MINT","UNSUPPORTED_QUOTE_DECIMALS","UNSUPPORTED_POOL_MODEL",
  "MISSING_VSOL","MISSING_VTOKENS","NONFINITE_VSOL","NONFINITE_VTOKENS",
  "NONPOSITIVE_VSOL","NONPOSITIVE_VTOKENS","INCONSISTENT_WSOL_RESERVES",
  "PUMPDEV_NOT_OBSERVED","CURVE_MODEL_REJECTED"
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
 // Pool-based liquidity (e.g. PumpSwap) needs its own validated constant-product
 // model, decimals, and route costs. Never interpret pool reserves as curve reserves.
 if(String(raw.source||"").toLowerCase().includes("pumpswap")||
    raw.poolBaseReserves!==undefined || raw.poolQuoteReserves!==undefined)
   return {status:"UNSUPPORTED_POOL_MODEL"};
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
