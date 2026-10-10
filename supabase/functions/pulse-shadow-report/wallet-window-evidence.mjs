// RLS-scoped, read-only samples of EACH recent benchmark window.
// A global 1,000-event cap can erase quieter B wallets when an active C
// dominates the results. Each window has its own explicit boundary and cap.
export const SAMPLE_MAX_WINDOWS=6;
export const SAMPLE_WINDOW_EVENT_CAP=1000;
const BASE58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function buildWindowEventQueries(windows,userId){
 if(!Array.isArray(windows)||typeof userId!=="string"||!userId)
   throw new TypeError("WALLET_EVIDENCE_INPUT_INVALID");
 return windows.slice(0,SAMPLE_MAX_WINDOWS).map(window=>{
  const end=Date.parse(String(window?.created_at||""));
  const duration=Number(window?.duration_ms);
  const wallets=window?.provider_status?.monitored_wallets;
  if(!Number.isFinite(end)||!Number.isFinite(duration)||duration<5000||duration>30000||
    !Array.isArray(wallets)||!wallets.length||wallets.length>5||
    !wallets.every(x=>typeof x==="string"&&BASE58.test(x)))
    throw new TypeError("WALLET_EVIDENCE_WINDOW_INVALID");
  const earliest=new Date(end-duration-2000).toISOString();
  const latest=new Date(end+2000).toISOString();
  return new URLSearchParams({
   select:"wallet,mint,signature,side,provider,received_ts",
   user_id:"eq."+userId,
   wallet:"in.("+[...new Set(wallets)].join(",")+")",
   received_ts:"gte."+earliest,
   received_ts:"lte."+latest,
   order:"received_ts.desc",
   limit:String(SAMPLE_WINDOW_EVENT_CAP)
  });
 });
}
export async function fetchWindowEventEvidence({url,access,userId,windows,request=fetch}){
 const evidence={status:"WINDOW_EVIDENCE_UNAVAILABLE",events:[],window_count:0,
  sampled_event_count:0,raw_event_count:0,capped_windows:0,
  scope:"LATEST_BENCHMARK_WINDOWS_NOT_CHAINWIDE"};
 try{
  if(typeof url!=="string"||!url||!access||typeof request!=="function")
   throw new TypeError("CONFIG_INVALID");
  const qs=buildWindowEventQueries(windows,userId);
  evidence.window_count=qs.length;
  if(!qs.length){evidence.status="NO_WINDOWS";return evidence;}
  const batches=await Promise.all(qs.map(async q=>{
   const res=await request(url+"/rest/v1/pulse_events?"+q,access);
   if(!res?.ok)throw new Error("WINDOW_EVENT_HTTP_FAILURE");
   const list=await res.json();
   if(!Array.isArray(list))throw new Error("WINDOW_EVENT_INVALID_RESPONSE");
   return list;
  }));
  evidence.raw_event_count=batches.reduce((n,x)=>n+x.length,0);
  evidence.capped_windows=batches.filter(x=>x.length>=SAMPLE_WINDOW_EVENT_CAP).length;
  if(evidence.capped_windows){evidence.status="WINDOW_EVENT_CAP_REACHED";return evidence;}
  const uniq=new Map();
  for(const list of batches)for(const e of list){
   if(!e||typeof e.wallet!=="string"||typeof e.signature!=="string"||
     !["pumpdev","pumpportal"].includes(e.provider)||!["BUY","SELL"].includes(e.side))
    throw new Error("WINDOW_EVENT_MALFORMED");
   const k=JSON.stringify([e.provider,e.signature]);
   if(!uniq.has(k))uniq.set(k,e);
  }
  evidence.events=[...uniq.values()];
  evidence.sampled_event_count=evidence.events.length;
  evidence.status="COMPLETE_WINDOW_SAMPLE";
 }catch{evidence.status="WINDOW_EVIDENCE_UNAVAILABLE";evidence.events=[];evidence.sampled_event_count=0;}
 return evidence;
}
