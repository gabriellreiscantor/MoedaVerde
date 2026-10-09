import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Read-only SHADOW research endpoint. Never submits orders or mutates trade rows.
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS"};
const delays = [0,50,100,250,500,1000,2000];
const json = (x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{...cors,"Content-Type":"application/json"}});
const num = (v:unknown)=>v===null||v===undefined?NaN:Number(v);
// A delayed-entry counterfactual is evaluated on the ORIGINAL exit tick.
// This fixes size-dependent exit price impact, but DOES NOT replay a new
// EXIT trigger or model network/priority/tips and is NOT an executable quote.
function analyze(trade:Record<string,unknown>){
  const stake=num(trade.shadow_stake_sol), originalTokens=num(trade.entry_tokens);
  const meta=trade.metadata && typeof trade.metadata==="object" ? trade.metadata as Record<string,unknown> : {};
  const observations=Array.isArray(meta.latency_snapshots)?meta.latency_snapshots as Record<string,unknown>[]:[];
  const exit=meta.exit_reserve_snapshot_v1 && typeof meta.exit_reserve_snapshot_v1==="object"
    ? meta.exit_reserve_snapshot_v1 as Record<string,unknown> : {};
  const vSol=num(exit.v_sol_raw), vTok=num(exit.v_tokens_raw);
  const decimals=num(exit.token_decimals_assumed);
  const observedExitMs=Date.parse(String(exit.observed_ts||""));
  const closeMs=Date.parse(String(trade.exit_ts||""));
  const originalFee=num(trade.exit_protocol_fee_sol), originalGross=num(trade.exit_gross_proceeds_sol);
  const suppliedFeeRate=num(trade.entry_protocol_fee_rate);
  const inferredFeeRate=originalGross>0?originalFee/originalGross:NaN;
  const feeRate=Number.isFinite(suppliedFeeRate)?suppliedFeeRate:inferredFeeRate;
  const ready=trade.status==="CLOSED" && stake>0 && originalTokens>0 &&
    vSol>0 && vTok>0 && Number.isInteger(decimals) && decimals===6 &&
    Number.isFinite(closeMs) && Number.isFinite(observedExitMs) &&
    Math.abs(closeMs-observedExitMs)<=1000 &&
    feeRate>=0 && feeRate<1 && exit.execution_status==="SHADOW_OBSERVED_RESERVES";
  const points=delays.map(delay=>{
    const x=observations.find(p=>num(p.target_delay_ms)===delay);
    const newTokens=num(x?.modeled_entry_tokens);
    const entryObservedMs=Date.parse(String(x?.observed_ts||""));
    if(!ready || x?.status!=="MODELED_QUOTE_FROM_OBSERVED_RESERVES" ||
       !Number.isFinite(newTokens) || newTokens<=0 || !Number.isFinite(entryObservedMs)){
      return {delay_ms:delay,status:"NO_VALID_DATA",approximate_pnl_sol:null,approximate_pnl_pct:null};
    }
    // A quote observed after the original exit cannot be used to enter
    // an already-closed reference trade.
    if(entryObservedMs>observedExitMs){
      return {delay_ms:delay,status:"ENTRY_AFTER_EXIT",approximate_pnl_sol:null,approximate_pnl_pct:null};
    }
    const rawTokens=newTokens * (10**decimals);
    const grossSol=(vSol * rawTokens / (vTok+rawTokens))/1e9;
    if(!Number.isFinite(grossSol)||grossSol<=0) {
      return {delay_ms:delay,status:"INVALID_CURVE_QUOTE",approximate_pnl_sol:null,approximate_pnl_pct:null};
    }
    const pnl=grossSol*(1-feeRate)-stake;
    return {delay_ms:delay,status:"CURVE_EXIT_REPLAY_SCENARIO",
      approximate_pnl_sol:pnl,approximate_pnl_pct:100*pnl/stake,
      modeled_gross_exit_sol:grossSol,modeling_warning:"Same reference exit tick; exit rules are not re-triggered for delayed entry."};
  });
  return {trade_id:trade.id,wallet:trade.wallet,status:trade.status,
    original_partial_pnl_sol:trade.net_pnl_sol,modeled_exit_ready:ready,
    replay_method:ready?"EXIT_RESERVES_SAME_TICK_V1":"MISSING_VALID_EXIT_RESERVES",
    valid_delay_points:points.filter(x=>x.status==="CURVE_EXIT_REPLAY_SCENARIO").length,
    cost_model_status:trade.cost_model_status,scenario_costs:"NETWORK_PRIORITY_TIPS_UNMEASURED",points};
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  const auth=req.headers.get("authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(auth))return json({ok:false,error:"AUTH_REQUIRED"},401);
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_ANON_KEY");
  if(!url||!key)return json({ok:false,error:"SERVER_ENV_MISSING"},500);
  // Validate token with Auth, then query PostgREST under the same user's RLS.
  const who=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});
  if(!who.ok)return json({ok:false,error:"INVALID_USER_SESSION"},401);
  const user=await who.json();
  if(typeof user?.id!=="string")return json({ok:false,error:"INVALID_USER"},401);
  const q=new URLSearchParams({select:"id,wallet,status,shadow_stake_sol,entry_tokens,entry_protocol_fee_rate,exit_ts,exit_gross_proceeds_sol,exit_protocol_fee_sol,net_pnl_sol,cost_model_status,metadata",
    user_id:"eq."+user.id,order:"created_at.desc",limit:"100"});
  const res=await fetch(url+"/rest/v1/pulse_shadow_trades?"+q,{headers:{apikey:key,Authorization:auth}});
  if(!res.ok)return json({ok:false,error:"SHADOW_QUERY_FAILED",status:res.status},502);
  const rows=await res.json();
  if(!Array.isArray(rows))return json({ok:false,error:"INVALID_DB_RESPONSE"},502);
  const analyzed=rows.map(analyze);
  const grouped=new Map<string,{wallet:string,trades:number,closed:number,valid_delay_points:number}>();
  for(const t of analyzed){const wallet=String(t.wallet||"");const cur=grouped.get(wallet)||{wallet,trades:0,closed:0,valid_delay_points:0};cur.trades++;if(t.status==="CLOSED")cur.closed++;cur.valid_delay_points+=t.valid_delay_points;grouped.set(wallet,cur);}
  return json({ok:true,mode:"SHADOW_READ_ONLY",count:analyzed.length,qualified_delay_points:analyzed.reduce((n,t)=>n+t.valid_delay_points,0),
    wallets:[...grouped.values()],trades:analyzed,disclaimer:"P/L uses original exit reserve tick, not a delayed-entry exit replay. Missing network, priority, tips, transfer fees and executable quotes. Shadow only."});
});