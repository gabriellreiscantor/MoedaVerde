// Cold-path explanatory classifier for PumpDev SHADOW entry reserve evidence.
// Never construct a substitute quote from tokens, price, other pools or other feeds.
export const KNOWN_QUOTE_FAILURE_REASONS = Object.freeze([
 "MISSING_VSOL","MISSING_VTOKENS",
 "NONFINITE_VSOL","NONFINITE_VTOKENS",
 "NONPOSITIVE_VSOL","NONPOSITIVE_VTOKENS",
 "PUMPDEV_NOT_OBSERVED","CURVE_MODEL_REJECTED"
]);
export function classifyPumpdevQuote(event) {
 if(event?.provider!=="pumpdev")return "PUMPDEV_NOT_OBSERVED";
 const raw=event.raw;
 if(!raw||typeof raw!=="object")return "MISSING_VSOL";
 for(const [key,suffix] of [["vSolInBondingCurve","VSOL"],["vTokensInBondingCurve","VTOKENS"]]){
   const value=raw[key];
   if(value===undefined||value===null||value==="")return "MISSING_"+suffix;
   if(!Number.isFinite(Number(value)))return "NONFINITE_"+suffix;
   if(Number(value)<=0)return "NONPOSITIVE_"+suffix;
 }
 return "VALID_RESERVES";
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
