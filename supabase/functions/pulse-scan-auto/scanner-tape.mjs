// Conservative bounded *received* scanner event sample. Not a full live tape.
// A Solana signature may contain multiple distinct trades: reject ambiguous IDs.
export const SCAN_TAPE_CAP=120;
export function createScanTape({limit=SCAN_TAPE_CAP}={}){
 if(!Number.isInteger(limit)||limit<1||limit>SCAN_TAPE_CAP)throw Error("INVALID_CAP");
 const seen=new Map(),conflicts=new Set();
 let invalid=0,overflow=0,collision=0,retransmissions=0,observed=0;
 const string=v=>typeof v==="string"?v.trim():"";
 const num=v=>v==null||v===""?null:(Number.isFinite(Number(v))?Number(v):null);
 return {
  receive(raw,receivedTsMs){
   if(!raw||typeof raw!=="object"||Array.isArray(raw)||!Number.isSafeInteger(receivedTsMs))return;
   const side=string(raw.txType).toLowerCase();
   if(side!=="buy"&&side!=="sell")return;
   observed++;
   const signature=string(raw.signature||raw.txSignature||raw.transactionSignature||raw.tx),
    mint=string(raw.mint),wallet=string(raw.traderPublicKey);
   if(!/^[1-9A-HJ-NP-Za-km-z]{50,128}$/.test(signature)||!mint||!wallet){invalid++;return;}
   let fingerprint;
   try{fingerprint=JSON.stringify(raw)}catch{invalid++;return;}
   if(!fingerprint||fingerprint.length>14000){invalid++;return;}
   if(conflicts.has(signature))return;
   const prior=seen.get(signature);
   if(prior){
    if(prior.fingerprint===fingerprint){retransmissions++;return;}
    seen.delete(signature);conflicts.add(signature);collision++;return;
   }
   if(seen.size>=limit){overflow++;return;}
   const pool=raw.pool??raw.canonicalPool??raw.venue??raw.market??raw.source??raw.bondingCurveKey;
   seen.set(signature,{fingerprint,event:{
    provider:"pumpdev",signature,mint,wallet,side:side.toUpperCase(),
    solAmount:num(raw.solAmount??raw.sol_amount??raw.amountSol),
    tokenAmount:num(raw.tokenAmount??raw.token_amount??raw.amountTokens),
    pool:pool==null?null:String(pool),sourceEventTsMs:null,receivedTsMs,
    raw:{...raw,pulse_capture_scope:"DISCOVERY_30S_SAMPLE_NOT_COMPLETE_FEED",
     pulse_timestamp_is_received_not_chain_verified:true,
     pulse_real_execution_proven:false}
   }});
  },
  snapshot(){
   const events=[...seen.values()].map(v=>v.event);
   return {events,report:{
    status:invalid||overflow||collision?"PARTIAL_OBSERVED_SAMPLE":"BOUNDED_OBSERVED_SAMPLE",
    received_valid_trade_messages:observed,retained_unique_signatures:events.length,
    conflicting_signatures_excluded:collision,unverifiable_excluded:invalid,
    sample_cap_exceeded:overflow,identical_retransmissions:retransmissions,
    all_market_coverage_proven:false,continuous_feed_proven:false,execution_proven:false
   }};
  }
 };
}
