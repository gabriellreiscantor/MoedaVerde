import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {WSOL,STAKES,SLIPPAGE_BPS,validMint,verifyRoute,evaluatePair} from "./quote-guard.mjs";
import {assessQuoteReadiness} from "./quote-readiness.mjs";
// Authenticated read-only two-legged quote. No secret keys, no swap, no signing.
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,code=200)=>new Response(JSON.stringify(data),{status:code,headers:{...cors,"Content-Type":"application/json"}});
async function quote(key:string,inputMint:string,outputMint:string,amount:string){
 const u=new URL("https://api.jup.ag/swap/v1/quote");
 u.search=new URLSearchParams({inputMint,outputMint,amount,slippageBps:String(SLIPPAGE_BPS),instructionVersion:"V2"}).toString();
 try{
  const r=await fetch(u,{method:"GET",headers:{"x-api-key":key},signal:AbortSignal.timeout(7000)});
  if(!r.ok)return {ok:false,status:"UPSTREAM_HTTP_FAILURE",http_status:r.status};
  const x=await r.json();
  if(!x||typeof x!=="object"||x.error)return {ok:false,status:"UPSTREAM_ROUTE_UNAVAILABLE"};
  return {ok:true,value:x,at:new Date().toISOString()};
 }catch{return {ok:false,status:"UPSTREAM_NETWORK_FAILURE"};}
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({ok:false,status:"METHOD_NOT_ALLOWED"},405);
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer\s+\S+$/i.test(auth))return reply({ok:false,status:"AUTH_REQUIRED"},401);
 const root=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!root||!anon)return reply({ok:false,status:"SERVER_ENV_MISSING"},503);
 let body:any={};
 try{body=await req.json();}catch{return reply({ok:false,status:"INVALID_JSON"},400);}
 const statusOnly=body?.action==="status";
 const mint=body?.mint,stakeSol=body?.stake_sol;
 if(!statusOnly&&(!validMint(mint)||!STAKES.includes(stakeSol)))
  return reply({ok:false,status:"INVALID_MINT_OR_STAKE"},400);
 const headers={apikey:anon,Authorization:auth};
 const check=await fetch(root+"/auth/v1/user",{headers}).catch(()=>null);
 if(!check?.ok)return reply({ok:false,status:"SESSION_INVALID"},401);
 const user=await check.json().catch(()=>null);
 if(typeof user?.id!=="string")return reply({ok:false,status:"SESSION_INVALID"},401);
 // User-scoped PostgREST (RLS) is required even for status. A globally fresh
 // token cannot make a different, stale mint eligible for a trade quote.
 const query=new URLSearchParams({select:"mint,received_ts",user_id:"eq."+user.id,
  provider:"eq.pumpdev",order:"received_ts.desc",limit:"1"});
 if(!statusOnly)query.set("mint","eq."+mint);
 const source=await fetch(root+"/rest/v1/pulse_events?"+query,{headers}).catch(()=>null);
 if(!source?.ok)return reply({ok:true,status:"EVENT_SOURCE_UNAVAILABLE",approvedForTrading:false});
 const observed=await source.json().catch(()=>null);
 if(!Array.isArray(observed))return reply({ok:true,status:"INVALID_EVENT_SOURCE",approvedForTrading:false});
 const key=Deno.env.get("JUPITER_API_KEY")?.trim();
 const readiness=assessQuoteReadiness({lastReceivedAt:observed[0]?.received_ts,
  nowMs:Date.now(),providerKeyConfigured:Boolean(key)});
 if(statusOnly)return reply({ok:true,action:"status",...readiness,
  mode:"SHADOW_READ_ONLY",provider:"JUPITER_METIS_V1",
  note:"Authenticated event freshness + secret presence only. API key validity and executable liquidity NOT tested."});
 if(observed.length===0)return reply({ok:true,status:"TOKEN_NOT_IN_AUTHENTICATED_EVENTS",
  ...readiness,approvedForTrading:false});
 if(readiness.status!=="READY_TO_REQUEST_RESEARCH_QUOTES")
  return reply({ok:true,...readiness,phase:"BEFORE_UPSTREAM_QUOTE",
   note:"Never quote stale or future-dated signal as executable market opportunity."});
 const input=String(Math.round(stakeSol*1e9));
 const buy=await quote(key,WSOL,mint,input);
 if(!buy.ok)return reply({ok:true,status:buy.status,phase:"BUY",
  http_status:buy.http_status||null,approvedForTrading:false});
 const validatedBuy=verifyRoute(buy.value,WSOL,mint,input);
 if(!validatedBuy)return reply({ok:true,status:"BUY_QUOTE_INVALID",approvedForTrading:false});
 const sell=await quote(key,mint,WSOL,validatedBuy.out);
 if(!sell.ok)return reply({ok:true,status:sell.status,phase:"SELL",
  http_status:sell.http_status||null,approvedForTrading:false});
 const sellMinBuy=await quote(key,mint,WSOL,validatedBuy.min);
 if(!sellMinBuy.ok)return reply({ok:true,status:sellMinBuy.status,phase:"SELL_MINIMUM_BUY",
  http_status:sellMinBuy.http_status||null,approvedForTrading:false});
 const pair=evaluatePair({mint,stakeSol,buy:buy.value,sell:sell.value,
  sellMinBuy:sellMinBuy.value,buyAt:buy.at,sellAt:sell.at,
  sellMinBuyAt:sellMinBuy.at});
 return reply({ok:true,...pair,mode:"SHADOW_READ_ONLY",provider:"JUPITER_METIS_V1",
  ...{source_last_received_at:readiness.source_last_received_at,
     source_age_at_request_ms:readiness.source_age_ms,source_fresh_at_request:readiness.source_fresh},
  source_event_at:observed[0]?.received_ts||null,
  warning:"THREE sequential quotes, not simultaneous. The minimum-buy re-quote is a stress scenario, NOT a fill, guaranteed min sell, executable PnL, or trading permission. Network fees and priority are hypothetical."});
});
