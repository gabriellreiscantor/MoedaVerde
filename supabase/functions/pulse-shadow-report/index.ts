import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Read-only SHADOW research endpoint. Never submits orders or mutates trade rows.
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS"};
const delays = [0,50,100,250,500,1000,2000];
const json = (x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{...cors,"Content-Type":"application/json"}});
const num = (v:unknown)=>v===null||v===undefined?NaN:Number(v);
function analyze(trade:Record<string,unknown>){
  const stake=num(trade.shadow_stake_sol), tokens=num(trade.entry_tokens);
  const gross=num(trade.exit_gross_proceeds_sol), fee=num(trade.exit_protocol_fee_sol);
  const meta=trade.metadata && typeof trade.metadata==="object" ? trade.metadata as Record<string,unknown> : {};
  const snapshots=Array.isArray(meta.latency_snapshots)?meta.latency_snapshots as Record<string,unknown>[]:[];
  const complete=trade.status==="CLOSED" && [stake,tokens,gross,fee].every(Number.isFinite)&&stake>0&&tokens>0&&gross>=0&&fee>=0;
  const points=delays.map(delay=>{
    const s=snapshots.find(x=>num(x.target_delay_ms)===delay);
    const entry=num(s?.modeled_entry_tokens);
    if(!complete||s?.status!=="MODELED_QUOTE_FROM_OBSERVED_RESERVES"||!Number.isFinite(entry)||entry<=0)
      return {delay_ms:delay,status:"NO_VALID_DATA",approximate_pnl_sol:null,approximate_pnl_pct:null};
    const ratio=entry/tokens;
    const pnl=ratio*(gross-fee)-stake;
    return {delay_ms:delay,status:"PROPORTIONAL_EXIT_APPROXIMATION",approximate_pnl_sol:pnl,approximate_pnl_pct:100*pnl/stake};
  });
  return {trade_id:trade.id,wallet:trade.wallet,status:trade.status,original_partial_pnl_sol:trade.net_pnl_sol,
    modeled_exit_ready:complete,valid_delay_points:points.filter(x=>x.status!=="NO_VALID_DATA").length,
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
  const q=new URLSearchParams({select:"id,wallet,status,shadow_stake_sol,entry_tokens,exit_gross_proceeds_sol,exit_protocol_fee_sol,net_pnl_sol,cost_model_status,metadata",
    user_id:"eq."+user.id,order:"created_at.desc",limit:"100"});
  const res=await fetch(url+"/rest/v1/pulse_shadow_trades?"+q,{headers:{apikey:key,Authorization:auth}});
  if(!res.ok)return json({ok:false,error:"SHADOW_QUERY_FAILED",status:res.status},502);
  const rows=await res.json();
  if(!Array.isArray(rows))return json({ok:false,error:"INVALID_DB_RESPONSE"},502);
  const analyzed=rows.map(analyze);
  const grouped=new Map<string,{wallet:string,trades:number,closed:number,valid_delay_points:number}>();
  for(const t of analyzed){const wallet=String(t.wallet||"");const cur=grouped.get(wallet)||{wallet,trades:0,closed:0,valid_delay_points:0};cur.trades++;if(t.status==="CLOSED")cur.closed++;cur.valid_delay_points+=t.valid_delay_points;grouped.set(wallet,cur);}
  return json({ok:true,mode:"SHADOW_READ_ONLY",count:analyzed.length,qualified_delay_points:analyzed.reduce((n,t)=>n+t.valid_delay_points,0),
    wallets:[...grouped.values()],trades:analyzed,disclaimer:"P/L is proportional-exit approximation, not historical executed profit; transaction costs still incomplete."});
});