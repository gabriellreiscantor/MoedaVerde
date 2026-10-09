// Pure, read-only delayed ENTRY + re-triggered EXIT on *observed* sparse reserve ticks.
// Does NOT assume fill, uninterrupted monitoring, a complete orderbook, or profit.
const RULES=Object.freeze({hardStopPct:-8,takeProfitPct:12,trailingActivationPct:6,trailingGivebackPct:3,
 timeStopMs:20000,timeStopMinNetPct:2});
const TARGET_DELAYS=Object.freeze([50,100,250,500]);
const numeric=v=>v===null||v===undefined||v===""?NaN:Number(v);
export function replayDelayedExit(trade,delayMs){
 const empty=(status,detail)=>({delay_ms:delayMs,status,detail:detail||null,
  modeled_pnl_sol:null,modeled_exit_reason:null,observed_entry_delay_ms:null,
  observed_exit_delay_ms:null,execution_proven:false});
 const tape=trade?.metadata?.reserve_tape_v1;
 if(tape?.version!=="RESERVE_TAPE_V1"||!Array.isArray(tape.ticks))return empty("NO_RESERVE_TAPE");
 if(tape.truncated===true)return empty("TRUNCATED_TAPE","Bounds exceeded: cannot exclude missing exit triggers.");
 if(!TARGET_DELAYS.includes(delayMs))return empty("UNSUPPORTED_DELAY");
 const fee=numeric(trade.entry_protocol_fee_rate),stake=numeric(trade.shadow_stake_sol);
 if(!(stake>0&&fee>=0&&fee<1))return empty("INVALID_STAKE_OR_FEE");
 if(trade.status!=="CLOSED"||trade?.metadata?.exit_reserve_snapshot_v1?.execution_status!=="SHADOW_OBSERVED_RESERVES")
  return empty("ORIGINAL_NOT_CLOSED_WITH_OBSERVED_RESERVES");
 if(tape.ticks.length<2)return empty("INSUFFICIENT_TICKS");
 let prevDelay=-1,prevTs=-1;
 const ticks=[];
 for(const p of tape.ticks){
  const delay=numeric(p?.delay_ms),sol=numeric(p?.v_sol_raw),tokens=numeric(p?.v_tokens_raw),
    ts=Date.parse(String(p?.observed_ts||""));
  if(!Number.isFinite(delay)||delay<0||delay<prevDelay||!(sol>0&&tokens>0)||
     !Number.isFinite(ts)||ts<prevTs)
    return empty("INVALID_TAPE_ORDER_OR_RESERVES");
  ticks.push({delay,sol,tokens,ts});
  prevDelay=delay;prevTs=ts;
 }
 // Same first-tick policy as the benchmark latency snapshots: [target,target+250].
 const entry=ticks.find(x=>x.delay>=delayMs&&x.delay<=delayMs+250);
 if(!entry)return empty("NO_DELAYED_ENTRY_TICK");
 const entryLamports=stake*1e9*(1-fee);
 const rawTokens=entry.tokens*entryLamports/(entry.sol+entryLamports);
 if(!(rawTokens>0&&Number.isFinite(rawTokens)))return empty("INVALID_ENTRY_QUOTE");
 let mfe=-Infinity,mae=Infinity,marks=0;
 for(const t of ticks){
  if(t.ts<=entry.ts || t.delay<=entry.delay)continue;
  const gross=(t.sol*rawTokens/(t.tokens+rawTokens))/1e9;
  const pnl=gross*(1-fee)-stake;
  if(!(gross>0&&Number.isFinite(pnl)))return empty("INVALID_EXIT_CURVE");
  const pct=100*pnl/stake;
  mfe=Math.max(mfe,pct);mae=Math.min(mae,pct);marks++;
  const elapsedMs=t.ts-entry.ts;
  let reason=null;
  if(pct<=RULES.hardStopPct)reason="HARD_STOP";
  else if(pct>=RULES.takeProfitPct)reason="TAKE_PROFIT";
  else if(mfe>=RULES.trailingActivationPct&&pct<=mfe-RULES.trailingGivebackPct)reason="TRAILING";
  else if(elapsedMs>=RULES.timeStopMs&&pct<RULES.timeStopMinNetPct)reason="TIME_STOP";
  if(reason)return {delay_ms:delayMs,status:"TRIGGER_OBSERVED_SPARSE_TICK",
    detail:"Experimental EXIT_V1 re-triggered on stored trade ticks. NOT a fill.",
    modeled_pnl_sol:pnl,modeled_pnl_pct:pct,modeled_exit_reason:reason,
    observed_entry_delay_ms:entry.delay,observed_exit_delay_ms:t.delay,
    observed_hold_ms:elapsedMs,marks_replayed:marks,execution_proven:false};
 }
 return {delay_ms:delayMs,status:marks?"CENSORED_NO_EXIT_TRIGGER":"CENSORED_NO_POST_ENTRY_TICK",
  detail:"No observed trigger before tape ended; no final P/L may be assigned.",
  modeled_pnl_sol:null,modeled_exit_reason:null,observed_entry_delay_ms:entry.delay,
  observed_exit_delay_ms:null,marks_replayed:marks,execution_proven:false};
}
export function auditDelayedExits(rows=[]){
 if(!Array.isArray(rows))throw new TypeError("Expected trade rows array");
 const results=rows.filter(t=>t?.status==="CLOSED").map(t=>({
  trade_id:t.id,original_partial_pnl_sol:t.net_pnl_sol,
  scenarios:TARGET_DELAYS.map(delay=>replayDelayedExit(t,delay))
 }));
 const summary=TARGET_DELAYS.map(delay=>{
  const values=results.map(r=>r.scenarios.find(s=>s.delay_ms===delay));
  const good=values.filter(x=>x.status==="TRIGGER_OBSERVED_SPARSE_TICK");
  const sum=good.reduce((a,x)=>a+x.modeled_pnl_sol,0);
  return {target_delay_ms:delay,closed_scanned:results.length,
    observed_exit_count:good.length,
    no_reserve_tape_count:values.filter(x=>x.status==="NO_RESERVE_TAPE").length,
    censored_count:values.filter(x=>x.status.startsWith("CENSORED")).length,
    other_excluded_count:values.length-good.length-values.filter(x=>x.status==="NO_RESERVE_TAPE"||x.status.startsWith("CENSORED")).length,
    modeled_pnl_sol:good.length?sum:null,
    modeled_wins:good.filter(x=>x.modeled_pnl_sol>0).length};
 });
 return {status:"SPARSE_TICK_RETRIGGER_RESEARCH_ONLY",trade_window_limit:100,
  source:"future_pulse_benchmark_reserve_tape_v1",summary,complete_executable_backtest:false,
  fees_complete:false,
  note:"Only ticks saved AFTER deployment can be replayed; past 30 trades have no tape. Censored positions NEVER receive fabricated exit P/L. Missing ticks may conceal earlier triggers."};
}
