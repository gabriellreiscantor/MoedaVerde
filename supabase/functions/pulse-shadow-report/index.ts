import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { analyze } from "./analysis.mjs";
import { auditShadowWallets } from "./wallet-audit.mjs";
import { auditShadowEconomics } from "./economic-audit.mjs";
import { auditStakeSizes } from "./stake-sensitivity.mjs";
import { auditDelayedExits } from "./delayed-exit-replay.mjs";
import { auditCapital } from "./bankroll-audit.mjs";
import { auditPhaseTwoEvidence } from "./phase-two-evidence.mjs";
import { auditCostLedger } from "./cost-ledger.mjs";
import { auditExitV2Readiness } from "./exit-v2-readiness.mjs";
import { auditWalletSamples } from "./wallet-samples.mjs";
import { fetchWindowEventEvidence } from "./wallet-window-evidence.mjs";
import { auditSignalSourceQuality } from "./signal-source-quality.mjs";
import { fetchWalletFollowthrough } from "./wallet-followthrough.mjs";

// Read-only SHADOW research endpoint. Never submits orders or mutates trade rows.
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json = (body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});

Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
  let body:Record<string,unknown>={};
  try{const input=await req.json();if(input&&typeof input==="object"&&!Array.isArray(input))body=input;}catch{}
  const walletResearchRequested=body.include_wallet_research===true;
  const auth=req.headers.get("authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(auth))return json({ok:false,error:"AUTH_REQUIRED"},401);
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_ANON_KEY");
  if(!url||!key)return json({ok:false,error:"SERVER_ENV_MISSING"},500);
  // Validate token with Auth, then query PostgREST under the same user's RLS.
  const who=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});
  if(!who.ok)return json({ok:false,error:"INVALID_USER_SESSION"},401);
  const user=await who.json();
  if(typeof user?.id!=="string")return json({ok:false,error:"INVALID_USER"},401);
  const q=new URLSearchParams({select:"id,signal_signature,wallet,mint,status,shadow_stake_sol,entry_tokens,entry_protocol_fee_rate,entry_protocol_fee_sol,entry_ts,exit_ts,exit_gross_proceeds_sol,exit_protocol_fee_sol,net_pnl_sol,cost_model_status,exit_rule_version,exit_reason,hold_ms,last_mark_ts,metadata",
    user_id:"eq."+user.id,order:"created_at.desc",limit:"100"});
  const discoveryQuery=new URLSearchParams({
    select:"address,scan_count,distinct_mints,buy_count_total,buy_sol_total,max_buy_sol,qualification,last_seen_at",
    user_id:"eq."+user.id,order:"scan_count.desc",limit:"200"
  });
  const access={headers:{apikey:key,Authorization:auth}};
  const opts=[
    new URLSearchParams({select:"address,category,enabled",user_id:"eq."+user.id,limit:"200"}),
    new URLSearchParams({select:"created_at,duration_ms,pumpportal_events,provider_status",
      user_id:"eq."+user.id,order:"created_at.desc",limit:"6"}),
    new URLSearchParams({select:"created_at",user_id:"eq."+user.id,order:"created_at.desc",limit:"2"})
  ];
  const endpoints=["pulse_wallets","pulse_feed_benchmarks","pulse_scans"];
  const [res,candidatesRes,...samples]=await Promise.all([
    fetch(url+"/rest/v1/pulse_shadow_trades?"+q,access),
    fetch(url+"/rest/v1/pulse_wallet_candidate_rollup?"+discoveryQuery,access),
    ...opts.map((item,i)=>fetch(url+"/rest/v1/"+endpoints[i]+"?"+item,access))
  ]);
  if(!res.ok)return json({ok:false,error:"SHADOW_QUERY_FAILED",status:res.status},502);
  const rows=await res.json();
  if(!Array.isArray(rows))return json({ok:false,error:"INVALID_DB_RESPONSE"},502);
  const candidateRows=candidatesRes.ok?await candidatesRes.json():null;
  const catalogAvailable=Array.isArray(candidateRows);
  const analyzed=rows.map(analyze);
  const walletAudit=auditShadowWallets(rows,analyzed,catalogAvailable?candidateRows:[]);
  const fetched=await Promise.all(samples.map(x=>x.ok?x.json():[]));
  const windows=Array.isArray(fetched[1])?fetched[1]:[];
  const eventEvidence=samples[1].ok?
    await fetchWindowEventEvidence({url,access,userId:user.id,windows}):
    {status:"WINDOWS_UNAVAILABLE",events:[],sampled_event_count:0};
  const available={wallets:samples[0].ok,
    events:eventEvidence.status==="COMPLETE_WINDOW_SAMPLE",
    windows:samples[1].ok,scans:samples[2].ok,candidates:catalogAvailable};
  const walletSamples=auditWalletSamples({
    wallets:Array.isArray(fetched[0])?fetched[0]:[],
    events:eventEvidence.events,
    windows,scans:Array.isArray(fetched[2])?fetched[2]:[],
    candidates:catalogAvailable?candidateRows:[],
    now:new Date().toISOString(),available
  });
  const signalSourceQuality=auditSignalSourceQuality(walletSamples,windows,eventEvidence);
  // Optional, explicit Scanner research only: avoid loading thousands of
  // events in every routine Shadow report. Authenticate and use the same RLS.
  const walletFollowthrough=walletResearchRequested?
    (catalogAvailable?await fetchWalletFollowthrough({
      url,access,userId:user.id,candidates:candidateRows,
      registry:Array.isArray(fetched[0])?fetched[0]:[]
    }):{status:"CANDIDATE_CATALOG_UNAVAILABLE",wallets:[],proof_of_edge:false,
       trade_execution_enabled:false}):null;
  const economicAudit=auditShadowEconomics(rows,analyzed);
  const costLedger=auditCostLedger(rows);
  const exitV2Readiness=auditExitV2Readiness(rows);
  const stakeAudit=auditStakeSizes(rows,analyzed);
  const delayedExitAudit=auditDelayedExits(rows);
  const capitalAudit=auditCapital(rows,analyzed);
  const phaseTwoEvidence=auditPhaseTwoEvidence(rows,analyzed,economicAudit,delayedExitAudit);
  const grouped=new Map<string,{wallet:string,trades:number,closed:number,valid_delay_points:number}>();
  for(const t of analyzed){const wallet=String(t.wallet||"");const cur=grouped.get(wallet)||{wallet,trades:0,closed:0,valid_delay_points:0};cur.trades++;if(t.status==="CLOSED")cur.closed++;cur.valid_delay_points+=t.valid_delay_points;grouped.set(wallet,cur);}
  return json({ok:true,mode:"SHADOW_READ_ONLY",count:analyzed.length,qualified_delay_points:analyzed.reduce((n,t)=>n+t.valid_delay_points,0),
    wallets:[...grouped.values()],trades:analyzed,
    wallet_audit:walletAudit,
    wallet_samples:walletSamples,
    wallet_sample_coverage:{status:eventEvidence.status,window_count:eventEvidence.window_count||0,
      sampled_event_count:eventEvidence.sampled_event_count||0,capped_windows:eventEvidence.capped_windows||0,
      scope:eventEvidence.scope||"LATEST_BENCHMARK_WINDOWS_NOT_CHAINWIDE"},
    signal_source_quality:signalSourceQuality,
    wallet_followthrough:walletFollowthrough,
    economic_audit:economicAudit,
    cost_ledger:costLedger,
    exit_v2_readiness:exitV2Readiness,
    stake_sensitivity:stakeAudit,
    delayed_exit_replay:delayedExitAudit,
    capital_audit:capitalAudit,
    phase_two_evidence:phaseTwoEvidence,
    wallet_audit_scope:{trades_window_limit:100,candidate_window_limit:200,
      wallet_event_sampling:"BOUNDED_PER_BENCHMARK_WINDOW",
      discovered_catalog_available:catalogAvailable,automated_wallet_promotion:false,
      evidence_not_live_execution:true},
    disclaimer:"Read-only research. Historical delay P/L uses the original exit tick; the new sparse tape-based exit replay requires NEW observations, censors incomplete paths and never proves executable fills. Fees incomplete. Shadow only."});
});