import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {persistCapturedEvents} from "./event-persistence.mjs";
import {selectProspectiveWallets,strictCurvePrice,normalizeProspectiveTrade,
 prospectivePriceReport,PROSPECTIVE_WINDOW_MS,PROSPECTIVE_SIGNAL_CUTOFF_MS,
 PROSPECTIVE_MAX_TOKEN_STREAMS,PROSPECTIVE_MAX_SIGNALS,PROSPECTIVE_MAX_EVENTS,
 PROSPECTIVE_MAX_SEEN_SIGNATURES,PROSPECTIVE_TARGETS_MS,PROSPECTIVE_MAX_MARK_LAG_MS,
 eligibleProspectiveSignal
} from "./prospective-tape.mjs";

// Explicit foreground RESEARCH only. Never updates registry, signals,
// SHADOW trades, or sends on-chain orders. Selects wallets on the SERVER only.
const cors={"Access-Control-Allow-Origin":"*",
 "Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info",
 "Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{
 status,headers:{...cors,"Content-Type":"application/json"}});
type Event=ReturnType<typeof normalizeProspectiveTrade>;
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer\s+\S+$/i.test(auth))return json({ok:false,error:"AUTH_REQUIRED"},401);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),
  service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return json({ok:false,error:"SERVER_ENV_MISSING"},500);
 const userRes=await fetch(url+"/auth/v1/user",{headers:{apikey:anon,Authorization:auth}});
 if(!userRes.ok)return json({ok:false,error:"INVALID_USER_SESSION"},401);
 const user=await userRes.json();
 if(typeof user?.id!=="string")return json({ok:false,error:"INVALID_USER"},401);
 const userId=user.id;
 let payload:Record<string,unknown>={};
 try{const body=await req.json();if(body&&typeof body==="object"&&!Array.isArray(body))payload=body;}catch{}
 if(payload.mode!=="PROSPECTIVE_OTHER_WALLET_TAPE")
  return json({ok:false,error:"EXPLICIT_RESEARCH_MODE_REQUIRED"},400);
 const headers={apikey:service,Authorization:"Bearer "+service};
 const catalogQ=new URLSearchParams({select:"address,scan_count,distinct_mints",
  user_id:"eq."+userId,order:"scan_count.desc",limit:"101"});
 const registryQ=new URLSearchParams({select:"address,category,enabled",
  user_id:"eq."+userId,limit:"201"});
 try{
  const [catalogRes,registryRes]=await Promise.all([
   fetch(url+"/rest/v1/pulse_wallet_candidate_rollup?"+catalogQ,{headers}),
   fetch(url+"/rest/v1/pulse_wallets?"+registryQ,{headers})
  ]);
  if(!catalogRes.ok||!registryRes.ok)
   return json({ok:false,error:"PROSPECTIVE_WALLET_LOOKUP_FAILED"},502);
  const catalog=await catalogRes.json(),registry=await registryRes.json();
  if(!Array.isArray(catalog)||!Array.isArray(registry)||
    catalog.length>=101||registry.length>=201)
   return json({ok:false,error:"PROSPECTIVE_WALLET_CATALOG_INCOMPLETE"},409);
  const selected=selectProspectiveWallets(catalog,registry);
  if(!selected.length)
   return json({ok:false,error:"NO_RECURRING_WALLETS_FOR_RESEARCH"},409);
  const selectedSet=new Set(selected.map(w=>w.address));
  const signalList:Array<{signature:string;wallet:string;mint:string;at:number;price:number;subscription_requested:boolean}>=[];
  const tapeEvents:NonNullable<Event>[]=[];
  // Signal baselines and first eligible marks only: this is not a general
  // raw market-tape archive. High-rate messages are counted, not persisted.
  const evidenceSignatures=new Set<string>();
  const seenSignatures=new Set<string>();
  const observedTargets=new Set<string>();
  const subscribedTokens=new Set<string>();
  const providerErrors:string[]=[];
  const observedByWallet=new Map(selected.map(w=>[w.address,{
   address:w.address,buys_seen:0,sells_seen:0,invalid_buy_quotes:0
  }]));
  let sourceTradeMessagesSeen=0,ignoredTradeMessages=0;
  let duplicateMessages=0,signatureSetCapped=false;
  const startedAt=Date.now();
  const socket=new WebSocket("wss://pumpdev.io/ws");
  let connected=false,subscribed=false,captureActive=true,truncated=false;
  let resolveFinish:()=>void=()=>{};
  const finished=new Promise<void>(resolve=>{resolveFinish=resolve;});
  const timer=setTimeout(resolveFinish,PROSPECTIVE_WINDOW_MS);
  socket.onopen=()=>{
   connected=true;
   try{
    socket.send(JSON.stringify({method:"subscribeAccountTrade",
      keys:selected.map(w=>w.address)}));
    subscribed=true;
   }catch{providerErrors.push("WALLET_SUBSCRIPTION_SEND_FAILED");}
  };
  socket.onerror=()=>{providerErrors.push("WEBSOCKET_ERROR");};
  socket.onclose=ev=>{
   if(captureActive){providerErrors.push("CLOSED_"+ev.code);resolveFinish();}
  };
  socket.onmessage=ev=>{
   if(!captureActive)return;
   const now=Date.now();
   try{
    const raw=JSON.parse(String(ev.data));
    if(raw?.type==="error"||raw?.error){
      providerErrors.push("PUMPDEV_"+String(raw.code||raw.error||"PROVIDER_ERROR").slice(0,80));return;
    }
    const event=normalizeProspectiveTrade(raw,now);
    if(!event)return;
    if(seenSignatures.has(event.signature)){duplicateMessages++;return;}
    if(seenSignatures.size>=PROSPECTIVE_MAX_SEEN_SIGNATURES){
      signatureSetCapped=true;ignoredTradeMessages++;return;
    }
    seenSignatures.add(event.signature);
    sourceTradeMessagesSeen++;
    const walletTracked=selectedSet.has(event.wallet);
    const tokenTracked=subscribedTokens.has(event.mint);
    if(!walletTracked&&!tokenTracked){ignoredTradeMessages++;return;}
    let evidenceNeeded=false;
    if(walletTracked){
      const counter=observedByWallet.get(event.wallet);
      if(counter){
       if(event.side==="BUY")counter.buys_seen++;
       if(event.side==="SELL")counter.sells_seen++;
       if(event.side==="BUY"&&now-startedAt<=PROSPECTIVE_SIGNAL_CUTOFF_MS&&
          strictCurvePrice(raw)==null)counter.invalid_buy_quotes++;
      }
    }
    // STRICT fairness: at most ONE valid BUY signal per recurring wallet.
    // The busiest wallet can no longer occupy the other wallet's reserved slot.
    if(eligibleProspectiveSignal({event,selectedWallets:selected,signals:signalList,
       now,startedAt})){
      if(subscribedTokens.size<PROSPECTIVE_MAX_TOKEN_STREAMS){
       let subscribedToken=subscribedTokens.has(event.mint);
       if(!subscribedToken){
        try{
         socket.send(JSON.stringify({method:"subscribeTokenTrade",keys:[event.mint]}));
         subscribedTokens.add(event.mint);
         subscribedToken=true;
        }catch{providerErrors.push("TOKEN_SUBSCRIPTION_SEND_FAILED");}
       }
       if(subscribedToken){
        signalList.push({signature:event.signature,wallet:event.wallet,mint:event.mint,
         at:now,price:strictCurvePrice(raw)!,subscription_requested:true});
        evidenceNeeded=true;
       }
      }
    }
    // Fixed 5/15/30 second targets, each backed by the FIRST valid later
    // trade from another wallet on that same token. The provider does not
    // independently ACK token subscriptions. Do not infer complete coverage.
    if(tokenTracked&&strictCurvePrice(raw)!=null){
      for(const sig of signalList){
       if(sig.mint!==event.mint||sig.wallet===event.wallet||
          sig.signature===event.signature||!sig.subscription_requested)continue;
       for(const target of PROSPECTIVE_TARGETS_MS){
        const key=sig.signature+":"+target;
        if(observedTargets.has(key))continue;
        if(now>=sig.at+target&&now<=sig.at+target+PROSPECTIVE_MAX_MARK_LAG_MS){
          observedTargets.add(key);
          evidenceNeeded=true;
        }
       }
      }
    }
    if(evidenceNeeded&&!evidenceSignatures.has(event.signature)){
      if(tapeEvents.length>=PROSPECTIVE_MAX_EVENTS){
       truncated=true;ignoredTradeMessages++;
      }else{
       evidenceSignatures.add(event.signature);
       tapeEvents.push(event);
      }
    }else if(!evidenceNeeded){
      ignoredTradeMessages++;
    }
   }catch{providerErrors.push("INVALID_PROVIDER_MESSAGE");}
  };
  await finished;
  captureActive=false;
  clearTimeout(timer);
  try{socket.close(1000,"prospective-window-closed");}catch{}
  const closedAt=Date.now();
  const report=prospectivePriceReport(signalList,tapeEvents,{startedAt,closedAt,
   connected,subscribed,errors:providerErrors,truncated,
   seenTradeMessages:sourceTradeMessagesSeen,
   ignoredTradeMessages,
   seenByWallet:[...observedByWallet.values()],
   oversizedSignatureSet:signatureSetCapped});
  report.duplicate_trade_messages=duplicateMessages;
  // Persist and verify source trade events BEFORE storing aggregate claims.
  // Missing rows cause a hard failure, not "zero price movement".
  const persistence=await persistCapturedEvents({userId,url,key:service,events:tapeEvents});
  if(persistence.missing_event_count!==0||
    persistence.verified_event_count!==persistence.unique_event_count)
   throw new Error("PROSPECTIVE_EVENTS_NOT_DURABLE");
  const saved={...report,
   status:report.status==="PROSPECTIVE_SPARSE_TAPE_RESEARCH"?
    "PROSPECTIVE_SPARSE_TAPE_VERIFIED":"INCOMPLETE_PROSPECTIVE_COLLECTION",
   wallet_selection:selected,
   feed_event_persistence:persistence,
   started_at:new Date(startedAt).toISOString(),
   ended_at:new Date(closedAt).toISOString(),
   observed_window_ms:closedAt-startedAt,
   raw_traffic_disclosure:"Messages not supporting selected baselines or fixed target marks are counted but deliberately not persisted. This is a sparse research sample, not a full feed archive."};
  const bench={user_id:userId,probe_wallet:selected[0].address,
   duration_ms:closedAt-startedAt,pumpdev_connected:connected,
   pumpportal_connected:false,pumpdev_events:tapeEvents.length,
   pumpportal_events:0,matched_signatures:0,pumpdev_first:0,pumpportal_first:0,ties:0,
   winner:"no_sample",
   provider_status:{probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE",
    prospective_tape:saved,event_persistence:persistence,
    research_only:true,approved_for_copy:false,
    no_shadow_entries:true,real_orders:false}};
  const persist=await fetch(url+"/rest/v1/pulse_feed_benchmarks",{
   method:"POST",headers:{...headers,"Content-Type":"application/json",Prefer:"return=minimal"},
   body:JSON.stringify([bench])});
  if(!persist.ok)throw new Error("PROSPECTIVE_BENCHMARK_PERSIST_HTTP_"+persist.status);
  return json({ok:true,mode:"PROSPECTIVE_OTHER_WALLET_TAPE",
   research:saved,checked_at:new Date().toISOString(),
   shadow_entries_created:0,real_orders:false,automatic_promotion:false});
 }catch(e){
  return json({ok:false,error:e instanceof Error?e.message:"PROSPECTIVE_UNKNOWN_ERROR"},500);
 }
});
