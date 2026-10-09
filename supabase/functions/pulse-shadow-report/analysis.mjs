// Shared, pure, shadow-only research model; imported by both Node tests and Edge Function.
const delays = Object.freeze([0,50,100,250,500,1000,2000]);
const num = v => v === null || v === undefined ? NaN : Number(v);
// A delayed-entry counterfactual is evaluated on the ORIGINAL exit tick.
// This fixes size-dependent exit price impact, but DOES NOT replay a new
// EXIT trigger or model network/priority/tips and is NOT an executable quote.
export function analyze(trade){
  const stake=num(trade.shadow_stake_sol), originalTokens=num(trade.entry_tokens);
  const meta=trade.metadata && typeof trade.metadata==="object" ? trade.metadata : {};
  const observations=Array.isArray(meta.latency_snapshots)?meta.latency_snapshots:[];
  const exit=meta.exit_reserve_snapshot_v1 && typeof meta.exit_reserve_snapshot_v1==="object"
    ? meta.exit_reserve_snapshot_v1 : {};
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
