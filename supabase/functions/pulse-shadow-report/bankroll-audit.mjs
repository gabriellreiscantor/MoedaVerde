// SHADOW ONLY: bounded-capital counterfactual over *previously observed* positions.
// We do not turn a sampled market return into a fill or promise future win rate.
// The original historical EXIT timestamp/rule is used, NOT a delayed-exit replay.
const num=v=>v===null||v===undefined||v===""?NaN:Number(v);
const BASE_NETWORK_FEE_SOL=0.000005;
const HYPOTHETICAL_PRIORITY_FEE_SOL=0.00005;
const LOCAL_PROVIDER_FEE_RATE=0.005;
const CURVE_DECIMALS=6;
export const BANKROLL_START_SOL=0.20;
export const BANKROLL_STAKES_SOL=Object.freeze([0.01,0.02]);
export const BANKROLL_MAX_LOSS_SOL=0.01;
function curveQuote(stake,fee,inSol,inTokens,outSol,outTokens){
  if(!(stake>0&&fee>=0&&fee<1&&inSol>0&&inTokens>0&&outSol>0&&outTokens>0))return null;
  const effective=stake*1e9*(1-fee);
  const rawTokens=inTokens*effective/(inSol+effective);
  if(!(rawTokens>0&&Number.isFinite(rawTokens)))return null;
  const grossOut=outSol*rawTokens/(outTokens+rawTokens)/1e9;
  return grossOut>0&&Number.isFinite(grossOut)?{grossOut,netOut:grossOut*(1-fee)}:null;
}
function eligibleTrade(t,a,targetDelayMs=0){
  if(t?.status!=="CLOSED"||!a?.modeled_exit_ready||a?.status!=="CLOSED")return null;
  const start=Date.parse(String(t.entry_ts||"")),end=Date.parse(String(t.exit_ts||""));
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  const fee=num(t.entry_protocol_fee_rate),originalStake=num(t.shadow_stake_sol);
  const pnl=num(t.net_pnl_sol),ex=t?.metadata?.exit_reserve_snapshot_v1;
  const baselineSnap=t?.metadata?.latency_snapshots?.find?.(x=>num(x?.target_delay_ms)===0);
  const snap=t?.metadata?.latency_snapshots?.find?.(x=>num(x?.target_delay_ms)===targetDelayMs);
  const inSol=num(snap?.v_sol_raw),inTok=num(snap?.v_tokens_raw);
  const outSol=num(ex?.v_sol_raw),outTok=num(ex?.v_tokens_raw);
  const exitMark=Date.parse(String(ex?.observed_ts||""));
  const snapMark=Date.parse(String(snap?.observed_ts||""));
  const baseMark=Date.parse(String(baselineSnap?.observed_ts||""));
  if(ex?.execution_status!=="SHADOW_OBSERVED_RESERVES"||
    Number(ex.token_decimals_assumed)!==CURVE_DECIMALS ||
    snap?.status!=="MODELED_QUOTE_FROM_OBSERVED_RESERVES"||
    !Number.isFinite(exitMark)||Math.abs(end-exitMark)>1000||
    !Number.isFinite(snapMark)||snapMark>exitMark||
    !(num(snap.delay_ms)>=targetDelayMs && num(snap.delay_ms)<=targetDelayMs+250)||
    !Number.isFinite(baseMark)||snapMark<baseMark||snapMark>end||
    !(originalStake>0)||!(fee>=0&&fee<1)||!Number.isFinite(pnl))return null;
  const baseline=curveQuote(originalStake,fee,num(baselineSnap?.v_sol_raw),
    num(baselineSnap?.v_tokens_raw),outSol,outTok);
  const current=curveQuote(originalStake,fee,inSol,inTok,outSol,outTok);
  const approved=a.points?.find?.(x=>x.delay_ms===0);
  const delayedPoint=a.points?.find?.(x=>x.delay_ms===targetDelayMs);
  if(!baseline||!current||approved?.status!=="CURVE_EXIT_REPLAY_SCENARIO"||
    delayedPoint?.status!=="CURVE_EXIT_REPLAY_SCENARIO"||
    Math.abs(baseline.netOut-originalStake-pnl)>1e-7||
    Math.abs(baseline.netOut-originalStake-num(approved.approximate_pnl_sol))>1e-7||
    Math.abs(current.netOut-originalStake-num(delayedPoint.approximate_pnl_sol))>1e-7)return null;
  return {id:String(t.id||""),signal:String(t.signal_signature||""),
    start:targetDelayMs===0?start:snapMark,end,fee,
    observed_entry_delay_ms:num(snap.delay_ms),inSol,inTok,outSol,outTok};
}
export function simulateCapital(rawTrades,analyzedTrades,{initial_sol=BANKROLL_START_SOL,
  stake_sol=0.02,max_realized_loss_sol=BANKROLL_MAX_LOSS_SOL,
  target_delay_ms=0,restrict_to_ids=null}={}){
  if(!Array.isArray(rawTrades)||!Array.isArray(analyzedTrades))throw new TypeError("Expected trade arrays");
  if(![initial_sol,stake_sol,max_realized_loss_sol].every(x=>Number.isFinite(x)&&x>0)||
    stake_sol>initial_sol||max_realized_loss_sol>initial_sol||
    ![0,50].includes(target_delay_ms)||
    (restrict_to_ids!==null && !(restrict_to_ids instanceof Set)))
    throw new RangeError("Invalid bankroll settings");
  const byId=new Map(analyzedTrades.map(x=>[String(x?.trade_id||""),x]));
  const positions=[];let excluded=0,duplicates=0;
  const seenIds=new Set(),seenSignals=new Set();
  for(const t of rawTrades){
    if(restrict_to_ids && !restrict_to_ids.has(String(t?.id||"")))continue;
    const x=eligibleTrade(t,byId.get(String(t?.id||"")),target_delay_ms);
    if(!x){excluded++;continue;}
    if(seenIds.has(x.id)||(x.signal&&seenSignals.has(x.signal))){duplicates++;continue;}
    seenIds.add(x.id);if(x.signal)seenSignals.add(x.signal);
    positions.push(x);
  }
  positions.sort((a,b)=>a.start-b.start||a.end-b.end||a.id.localeCompare(b.id));
  const txSideFee=BASE_NETWORK_FEE_SOL+HYPOTHETICAL_PRIORITY_FEE_SOL;
  let balance=initial_sol,lastExit=-Infinity,peak=initial_sol,maxDrawdown=0,
    taken=0,wins=0,losses=0,overlap=0,insufficient=0,halted=false,
    skippedAfterHalt=0,totalExtraFees=0;
  const sampled=[];
  for(const t of positions){
    if(halted){skippedAfterHalt++;continue;}
    if(t.start<lastExit){overlap++;continue;}
    const buyProviderFee=LOCAL_PROVIDER_FEE_RATE*stake_sol;
    const requiredAtBuy=stake_sol+buyProviderFee+txSideFee;
    if(balance+1e-12<requiredAtBuy){insufficient++;continue;}
    const q=curveQuote(stake_sol,t.fee,t.inSol,t.inTok,t.outSol,t.outTok);
    if(!q){excluded++;continue;}
    const sellProviderFee=LOCAL_PROVIDER_FEE_RATE*q.grossOut;
    const extraFees=buyProviderFee+sellProviderFee+2*txSideFee;
    const pnl=q.netOut-stake_sol-extraFees;
    // Each accepted trade is fully settled before any next non-overlapping one.
    // A position that starts BEFORE the previous exit is always skipped.
    balance+=pnl;
    lastExit=t.end;
    taken++;wins+=pnl>0?1:0;losses+=pnl<=0?1:0;
    totalExtraFees+=extraFees;
    peak=Math.max(peak,balance);
    maxDrawdown=Math.max(maxDrawdown,peak-balance);
    sampled.push({trade_id:t.id,modeled_net_pnl_sol:pnl,balance_after_sol:balance,
      entry_ts:new Date(t.start).toISOString(),exit_ts:new Date(t.end).toISOString()});
    if(initial_sol-balance>=max_realized_loss_sol-1e-12)halted=true;
  }
  return {
    initial_sol,stake_sol,max_realized_loss_sol,target_delay_ms,
    sample_restricted_to_paired_ids:restrict_to_ids!==null,
    eligible_trade_count:positions.length,
    final_balance_sol:balance,
    modeled_net_pnl_sol:balance-initial_sol,estimated_extra_fees_sol:totalExtraFees,
    accepted_trades:taken,modeled_wins:wins,modeled_losses:losses,
    skipped_due_to_overlap:overlap,skipped_due_to_insufficient_funds:insufficient,
    skipped_after_loss_halt:skippedAfterHalt,excluded_missing_or_inconsistent_data:excluded,
    excluded_duplicate:duplicates,
    halted_on_loss_limit:halted,max_realized_drawdown_sol:maxDrawdown,
    one_position_at_a_time:true,complete_costs:false,real_orders_placed:false,
    trade_audit:sampled
  };
}
export function auditCapital(rawTrades,analyzedTrades){
  if(!Array.isArray(rawTrades)||!Array.isArray(analyzedTrades))throw new TypeError("Expected trade arrays");
  const byId=new Map(analyzedTrades.map(x=>[String(x?.trade_id||""),x]));
  const pairedIds=new Set(rawTrades.filter(t=>eligibleTrade(t,byId.get(String(t?.id||"")),50))
    .map(t=>String(t.id)));
  const cases=BANKROLL_STAKES_SOL.map(stake_sol=>simulateCapital(rawTrades,analyzedTrades,{stake_sol}));
  const paired_cases=BANKROLL_STAKES_SOL.flatMap(stake_sol=>
    [0,50].map(target_delay_ms=>simulateCapital(rawTrades,analyzedTrades,{
      stake_sol,target_delay_ms,restrict_to_ids:pairedIds})));
  return {status:"CAPITAL_CONSTRAINED_SHADOW_HISTORICAL",base_bankroll_sol:BANKROLL_START_SOL,
    max_realized_loss_sol:BANKROLL_MAX_LOSS_SOL,route:"LOCAL_PRIORITY_50K_ASSUMED",
    cases,paired_cases,paired_trade_count:pairedIds.size,history_window_limit:100,
    evidence_limits:[
      "Single-wallet retrospective trade set, no proof of out-of-sample advantage.",
      "Original exit time/reason is held fixed; a smaller stake or delay may change exit triggers.",
      "Paired 0ms and nominal-50ms bankroll scenarios use IDENTICAL candidate trade IDs, not 30 vs 18.",
      "Nominal 50ms uses an observed quote at/after target (max target+250ms) not a real 50ms fill.",
      "Missing late quotes are excluded from the paired cohort, never counted as losses or free capital.",
      "Entries use observed reserve ticks with hypothetical instant fill; inclusion, failure and MEV not simulated.",
      "One position at a time; overlapping signals are skipped without assuming free capital.",
      "0.005 provider fee per buy and sell, two 0.000005 base network fees and 0.00005 assumed priority each; curve fees already in reprice.",
      "No actual balance, signing wallet, deposits, capital transfer or orders involved.",
      "Loss stops are bookkeeping only: cannot guarantee max loss against slippage, illiquidity or rugs."
    ],cost_model_complete:false,execution_enabled:false};
}
