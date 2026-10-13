// Pure authentication-scoped quote source freshness gate.
// Pump.fun research: market, route and reserve snapshots cannot be assumed
// current just because an old mint still exists in a database.
export const QUOTE_SOURCE_MAX_AGE_MS=120000;
export const QUOTE_SOURCE_FUTURE_TOLERANCE_MS=2000;
export function assessQuoteReadiness({lastReceivedAt,nowMs,providerKeyConfigured}={}){
 const fail=status=>({status,source_age_ms:null,
  source_fresh:false,provider_configured:providerKeyConfigured===true,
  quote_provider_verified:false,approvedForTrading:false});
 if(!Number.isSafeInteger(nowMs)||nowMs<=0)return fail("INVALID_CLOCK");
 const ts=typeof lastReceivedAt==="string"&&lastReceivedAt.trim()?
  Date.parse(lastReceivedAt):NaN;
 if(!Number.isFinite(ts))return fail("NO_VERIFIED_SOURCE_TIMESTAMP");
 const age=nowMs-ts;
 const basic={source_age_ms:age,source_last_received_at:new Date(ts).toISOString(),
  source_fresh:false,provider_configured:providerKeyConfigured===true,
  quote_provider_verified:false,approvedForTrading:false,
  source_max_age_ms:QUOTE_SOURCE_MAX_AGE_MS};
 if(age< -QUOTE_SOURCE_FUTURE_TOLERANCE_MS)
  return {...basic,status:"SOURCE_CLOCK_AHEAD"};
 if(age>QUOTE_SOURCE_MAX_AGE_MS)
  return {...basic,status:"SOURCE_TOO_OLD"};
 const eligible={...basic,source_fresh:true};
 if(providerKeyConfigured!==true)
  return {...eligible,status:"QUOTE_PROVIDER_NOT_CONFIGURED"};
 return {...eligible,status:"READY_TO_REQUEST_RESEARCH_QUOTES"};
}

// A historical event establishes token provenance, not a *current* trade
// signal. An independent CURRENT route quote may still be requested for research.
// Stale trade alerts stay blocked by the original freshness assessment.
export function assessResearchQuoteAdmission(readiness){
 if(!readiness||typeof readiness!=="object"||
    !readiness.provider_configured)
   return "QUOTE_PROVIDER_NOT_CONFIGURED";
 if(readiness.status==="READY_TO_REQUEST_RESEARCH_QUOTES")
   return "FRESH_SOURCE_RESEARCH_QUOTE_ALLOWED";
 if(readiness.status==="SOURCE_TOO_OLD")
   return "HISTORICAL_SOURCE_RESEARCH_QUOTE_ALLOWED";
 return "UNTRUSTED_SOURCE_TIMESTAMP";
}
