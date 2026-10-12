// Independent audit of requested subscriptions, attributable receipts and observed trades.
// An open socket or requested token is NOT proof of complete market/feed coverage.
const validMint=x=>typeof x==="string" && x.length>0 && x.length<100;
export function createSubscriptionCoverageAudit(){
 const mints=new Map();
 let launchRequests=0,launchAck=false,subscribeSent=0,unsubscribeSent=0;
 let controls=0,unattributed=0,unmatched=0,quotaSignals=0,capacityErrors=0,uniqueTrades=0;
 function requestNewToken(time){if(Number.isFinite(time))launchRequests++;}
 function requestToken(mint,time){
  if(!validMint(mint)||!Number.isFinite(time))return;
  subscribeSent++;
  if(!mints.has(mint)){
   if(mints.size>=512){capacityErrors++;return;}
   mints.set(mint,{activeAt:time,exposureMs:0,ack:false,trades:0});
  } else {
   const row=mints.get(mint);if(row.activeAt===null)row.activeAt=time;
  }
 }
 function unrequestToken(mint,time){
  if(!validMint(mint)||!Number.isFinite(time))return;
  unsubscribeSent++;
  const row=mints.get(mint);
  if(row&&row.activeAt!==null){row.exposureMs+=Math.max(0,time-row.activeAt);row.activeAt=null;}
 }
 function observeControl(raw){
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||typeof raw.type!=="string")return;
  controls++;
  const type=raw.type.toLowerCase(),label=String(raw.code??raw.message??"").slice(0,200);
  if(/throttl|quota|rate.?limit|429|message.?cap/i.test(type+" "+label))quotaSignals++;
  if(type!=="subscribed")return;
  if(raw.method==="subscribeNewToken"&&launchRequests>0&&(!raw.keys||(Array.isArray(raw.keys)&&raw.keys.length===0))){
   launchAck=true;return;
  }
  if(raw.method==="subscribeTokenTrade"&&Array.isArray(raw.keys)&&raw.keys.length>0&&raw.keys.every(validMint)){
   let matched=0;
   for(const key of raw.keys){
    const row=mints.get(key);
    if(row&&row.activeAt!==null){row.ack=true;matched++;}
    else unmatched++;
   }
   if(matched===raw.keys.length)return;
  }
  unattributed++;
 }
 function observeTrade(mint){const row=mints.get(mint);if(row&&row.activeAt!==null){row.trades++;uniqueTrades++;}}
 function snapshot(time){
  let acked=0,activeTradeMints=0,exposureMs=0;const samples=[];
  for(const [mint,row] of mints){
   const requestedMs=row.exposureMs+(Number.isFinite(time)&&row.activeAt!==null?Math.max(0,time-row.activeAt):0);
   exposureMs+=requestedMs;if(row.ack)acked++;if(row.trades>0)activeTradeMints++;
   if(samples.length<128)samples.push({mint,requested_exposure_ms:requestedMs,explicit_key_ack_seen:row.ack,unique_trades_observed:row.trades});
  }
  const requested=mints.size;
  return {
   version:"SUBSCRIPTION_COVERAGE_V1",
   new_token_subscription_requests_sent:launchRequests,new_token_explicit_ack_seen:launchAck,
   token_subscribe_requests_sent:subscribeSent,token_unsubscribe_requests_sent:unsubscribeSent,
   unique_mints_requested:requested,unique_mints_with_explicit_key_ack:acked,
   unique_mints_with_trade_observed:activeTradeMints,requested_mints_without_key_ack:requested-acked,
   requested_exposure_ms_total:exposureMs,unique_trade_events_observed:uniqueTrades,
   control_frames_received:controls,unattributed_subscribed_frames:unattributed,
   unmatched_key_ack_count:unmatched,quota_or_throttle_control_frames:quotaSignals,
   untracked_subscribe_requests:capacityErrors,token_exposure:samples,
   token_exposure_truncated:Math.max(0,requested-samples.length),
   subscription_evidence_status:quotaSignals>0?"PROVIDER_THROTTLE_OR_QUOTA_SIGNAL":
    acked===0?"REQUESTED_UNVERIFIED":acked===requested&&capacityErrors===0?"EXPLICIT_KEY_ACK_OBSERVED":"PARTIAL_KEY_ACK_OBSERVED",
   market_coverage_proven:false,subscription_delivery_guaranteed:false,provider_replay_proven:false,
   note:"Requests, ACKs and observed trades have different evidentiary scopes. Missing trades do not prove on-chain inactivity or full-feed coverage."
  };
 }
 return {requestNewToken,requestToken,unrequestToken,observeControl,observeTrade,snapshot};
}
