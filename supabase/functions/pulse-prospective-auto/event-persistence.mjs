// Auditable, idempotent SHADOW feed evidence writes.
// The benchmark cannot count a signal as durably backed by a feed event until
// the matching (user, provider, signature) exists in PostgREST. Never fabricate
// missing raw events from signal rows.
export const EVENT_WRITE_BATCH_ROWS=150;
export const EVENT_VERIFY_BATCH_ROWS=20;
const keyOf=x=>JSON.stringify([String(x.provider||""),String(x.signature||"")]);
const split=(xs,n)=>Array.from({length:Math.ceil(xs.length/n)},(_,i)=>xs.slice(i*n,(i+1)*n));

export function uniqueEventEvidence(events){
 if(!Array.isArray(events))throw new TypeError("EVENT_EVIDENCE_NOT_ARRAY");
 const out=new Map();
 for(const event of events){
  if(!event||!["pumpdev","pumpportal"].includes(event.provider)||
    typeof event.signature!=="string"||!event.signature.trim()||
    typeof event.wallet!=="string"||!event.wallet.trim()||
    typeof event.mint!=="string"||!event.mint.trim()||
    !["BUY","SELL"].includes(event.side)||
    !Number.isFinite(event.receivedTsMs))
    throw new TypeError("EVENT_EVIDENCE_INVALID");
  const key=keyOf(event);
  if(!out.has(key))out.set(key,event);
 }
 return [...out.values()];
}
function eventRow(userId,e){
 return {user_id:userId,provider:e.provider,signature:e.signature,wallet:e.wallet,
  mint:e.mint,side:e.side,sol_amount:e.solAmount,
  token_amount:e.tokenAmount,pool:e.pool,
  source_event_ts:Number.isFinite(e.sourceEventTsMs)&&e.sourceEventTsMs>0?
    new Date(e.sourceEventTsMs).toISOString():null,
  received_ts:new Date(e.receivedTsMs).toISOString(),
  source_to_received_ms:Number.isFinite(e.sourceEventTsMs)&&e.sourceEventTsMs>0?
    Math.max(0,e.receivedTsMs-e.sourceEventTsMs):null,
  raw_metadata:e.raw};
}
function asKeys(body,expected){
 if(!Array.isArray(body))throw new Error("EVENT_PERSIST_RESPONSE_INVALID");
 return new Set(body.filter(x=>x&&expected.has(keyOf(x))).map(keyOf));
}
export async function persistCapturedEvents({userId,url,key,events,request=fetch}){
 if(!userId||!url||!key||typeof request!=="function")
  throw new TypeError("EVENT_PERSIST_CONFIG_INVALID");
 const unique=uniqueEventEvidence(events), expected=new Set(unique.map(keyOf));
 const evidence={status:"VERIFIED_EVENT_ROWS",captured_count:events.length,
  unique_event_count:unique.length,insert_response_count:0,
  preexisting_verified_count:0,recovered_on_retry_count:0,
  verified_event_count:0,missing_event_count:0,
  verification_scope:"USER_PROVIDER_SIGNATURE",execution_proven:false};
 if(!unique.length)return evidence;
 const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",
  Prefer:"resolution=ignore-duplicates,return=representation"};
 const inserted=new Set();
 const write=async(batch)=>{
  const q=new URLSearchParams({on_conflict:"user_id,provider,signature",select:"provider,signature"});
  const r=await request(url+"/rest/v1/pulse_events?"+q,{method:"POST",headers,
    body:JSON.stringify(batch.map(x=>eventRow(userId,x)))});
  if(!r.ok)throw new Error("EVENT_PERSIST_HTTP_"+r.status);
  const body=await r.json();
  const keys=asKeys(body,expected);
  for(const k of keys)inserted.add(k);
  return keys;
 };
 for(const chunk of split(unique,EVENT_WRITE_BATCH_ROWS))await write(chunk);
 evidence.insert_response_count=inserted.size;
 let unresolved=unique.filter(x=>!inserted.has(keyOf(x)));
 // Duplicate-already-persisted events are legitimate, but must be checked
 // against the actual table; a 2xx POST with ON CONFLICT DO NOTHING is not proof.
 const exists=async(rows)=>{
  const found=new Set();
  for(const group of ["pumpdev","pumpportal"]){
   for(const batch of split(rows.filter(x=>x.provider===group),EVENT_VERIFY_BATCH_ROWS)){
    const quoted=batch.map(x=>'"'+x.signature.replaceAll("\\","\\\\").replaceAll('"','\\"')+'"');
    const q=new URLSearchParams({select:"provider,signature",user_id:"eq."+userId,
      provider:"eq."+group,signature:"in.("+quoted.join(",")+")",
      limit:String(EVENT_VERIFY_BATCH_ROWS)});
    const r=await request(url+"/rest/v1/pulse_events?"+q,{headers:{apikey:key,Authorization:"Bearer "+key}});
    if(!r.ok)throw new Error("EVENT_VERIFY_HTTP_"+r.status);
    const keys=asKeys(await r.json(),expected);
    for(const k of keys)found.add(k);
   }
  }
  return found;
 };
 if(unresolved.length){
  const preexisting=await exists(unresolved);
  evidence.preexisting_verified_count=preexisting.size;
  unresolved=unresolved.filter(x=>!preexisting.has(keyOf(x)));
 }
 if(unresolved.length){
  const retryItems=unresolved;
  const recovered=new Set();
  for(const chunk of split(retryItems,EVENT_WRITE_BATCH_ROWS)){
   const result=await write(chunk);
   for(const k of result)recovered.add(k);
  }
  const stillUnresolved=retryItems.filter(x=>!recovered.has(keyOf(x)));
  const verifiedAfterRetry=stillUnresolved.length?await exists(stillUnresolved):new Set();
  evidence.recovered_on_retry_count=recovered.size+verifiedAfterRetry.size;
  unresolved=stillUnresolved.filter(x=>!verifiedAfterRetry.has(keyOf(x)));
 }
 evidence.verified_event_count=unique.length-unresolved.length;
 evidence.missing_event_count=unresolved.length;
 if(unresolved.length)
  throw new Error("EVENT_PERSIST_INCOMPLETE_"+unresolved.length+"_OF_"+unique.length);
 return evidence;
}
