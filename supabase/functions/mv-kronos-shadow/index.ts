import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status:number, body:unknown){
  return new Response(JSON.stringify(body), {status, headers:corsHeaders});
}
function finite(n:unknown){
  return Number.isFinite(Number(n));
}
async function loadEndpointUrl(){
  const supabaseUrl=Deno.env.get("SUPABASE_URL");
  const serviceRole=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!supabaseUrl||!serviceRole)throw new Error("SUPABASE_RUNTIME_CONFIG_MISSING");
  const url=supabaseUrl+"/rest/v1/mv_model_registry?model_key=eq.kronos_small_v1&select=params&limit=1";
  const response=await fetch(url,{
    headers:{
      "apikey":serviceRole,
      "Authorization":"Bearer "+serviceRole,
      "Accept":"application/json"
    }
  });
  if(!response.ok)throw new Error("KRONOS_REGISTRY_LOOKUP_FAILED");
  const rows=await response.json();
  const params=rows?.[0]?.params||{};
  if(params.endpoint_ready!==true||typeof params.endpoint_url!=="string")throw new Error("KRONOS_NOT_READY");
  const parsed=new URL(params.endpoint_url);
  const host=parsed.hostname.toLowerCase();
  if(parsed.protocol!=="https:"||(!host.endsWith(".modal.run")&&!host.endsWith(".modal.direct"))){
    throw new Error("KRONOS_ENDPOINT_NOT_ALLOWED");
  }
  return params.endpoint_url.replace(/\/$/,"")+"/predict";
}

Deno.serve(async (req:Request) => {
  if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
  if(req.method!=="POST") return json(405,{ok:false,error:"METHOD_NOT_ALLOWED"});

  const auth=req.headers.get("Authorization")||"";
  if(!auth.startsWith("Bearer "))return json(401,{ok:false,error:"UNAUTHORIZED"});

  let body:any;
  try{ body=await req.json(); }
  catch{ return json(400,{ok:false,error:"INVALID_JSON"}); }

  if(body?.model_key!=="kronos_small_v1") return json(400,{ok:false,error:"INVALID_MODEL"});
  if(Number(body?.timeframe_seconds)!==60||Number(body?.horizon_minutes)!==5){
    return json(400,{ok:false,error:"INVALID_HORIZON"});
  }
  const symbol=String(body?.symbol||"").trim().toUpperCase();
  const raw=Array.isArray(body?.candles)?body.candles:[];
  if(!symbol||raw.length<40||raw.length>512) return json(400,{ok:false,error:"INVALID_CONTEXT"});

  const candles=[];
  let lastTs=0;
  for(const row of raw){
    const ts=Number(row?.ts),open=Number(row?.open),high=Number(row?.high),low=Number(row?.low),close=Number(row?.close);
    if(!finite(ts)||!finite(open)||!finite(high)||!finite(low)||!finite(close)||ts<=lastTs||low>high){
      return json(400,{ok:false,error:"INVALID_CANDLE"});
    }
    lastTs=ts;
    candles.push({ts,open,high,low,close});
  }

  let inferenceUrl:string;
  try{ inferenceUrl=await loadEndpointUrl(); }
  catch(e){ return json(503,{ok:false,error:String(e?.message||e)}); }

  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),28000);
  try{
    const upstream=await fetch(inferenceUrl,{
      method:"POST",
      headers:{
        "Authorization":auth,
        "Content-Type":"application/json"
      },
      signal:controller.signal,
      body:JSON.stringify({
        model_key:"kronos_small_v1",
        symbol,
        timeframe_seconds:60,
        horizon_minutes:5,
        candles
      })
    });
    const text=await upstream.text();
    let data:any={};
    try{ data=text?JSON.parse(text):{}; }catch{}
    if(!upstream.ok){
      const safeDetail=String(data?.error||data?.detail||text||"").slice(0,300);
      console.error("KRONOS_UPSTREAM_FAILED",upstream.status,safeDetail);
      return json(502,{
        ok:false,
        error:"KRONOS_UPSTREAM_FAILED",
        status:upstream.status,
        detail:safeDetail||null
      });
    }
    const direction=String(data?.direction||"").toUpperCase();
    const buyProbability=Number(data?.buy_probability);
    if(!["BUY","SELL"].includes(direction)||!Number.isFinite(buyProbability)||buyProbability<0||buyProbability>1){
      return json(502,{ok:false,error:"KRONOS_INVALID_RESPONSE"});
    }
    return json(200,{ok:true,prediction:data});
  }catch(e){
    const code=e instanceof DOMException&&e.name==="AbortError"?"KRONOS_TIMEOUT":"KRONOS_UNAVAILABLE";
    return json(503,{ok:false,error:code});
  }finally{
    clearTimeout(timeout);
  }
});
