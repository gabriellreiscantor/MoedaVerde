// Pulse: READ-ONLY counterfactual stake sizes on ALREADY OBSERVED pump curve reserves.
// This is not a fill/replay; same historical exit tick, no change to exit rules.
// Uses exact input-output reserve math from benchmark shadow build/mark V1.
const SIZE_SOL = Object.freeze([0.01,0.02,0.05,0.10]);
const DELAYS_MS = Object.freeze([0,50]); // 50 = first OBSERVED quote at/after 50ms (not actual 50ms fill)
const number=v=>v===null||v===undefined||v===""?NaN:Number(v);
const sum=a=>a.reduce((x,y)=>x+y,0);
const feeProfiles=Object.freeze([
  {id:"BASE_NETWORK_ONLY",buy_sell_provider_fraction:0,priority_each_sol:0},
  {id:"LOCAL_PRIORITY_50K",buy_sell_provider_fraction:0.005,priority_each_sol:.00005},
  {id:"LIGHTNING_PRIORITY_50K",buy_sell_provider_fraction:0.01,priority_each_sol:.00005}
]);
const BASE_FEE_EACH_SOL=0.000005;
function modelCurve(stake,feeRate,inSol,inTokens,outSol,outTokens){
  if(!(stake>0&&feeRate>=0&&feeRate<1&&inSol>0&&inTokens>0&&outSol>0&&outTokens>0))return null;
  const effective=stake*1e9*(1-feeRate);
  const rawTokens=inTokens-(inSol*inTokens)/(inSol+effective);
  if(!(rawTokens>0&&Number.isFinite(rawTokens)))return null;
  const grossOut=(outSol*rawTokens/(outTokens+rawTokens))/1e9;
  const curveNetPnl=grossOut*(1-feeRate)-stake;
  if(!(grossOut>0&&Number.isFinite(curveNetPnl)))return null;
  return {grossOut,curveNetPnl};
}
export function auditStakeSizes(rawTrades,analyzedTrades){
  if(!Array.isArray(rawTrades)||!Array.isArray(analyzedTrades))throw new TypeError("Array arguments required");
  const reports=new Map(analyzedTrades.map(x=>[String(x?.trade_id||""),x]));
  const usable=[];
  for(const t of rawTrades){
    const a=reports.get(String(t?.id||""));
    if(!a || a.status!=="CLOSED" || !a.modeled_exit_ready)continue;
    const exit=t?.metadata?.exit_reserve_snapshot_v1;
    const snapshots=t?.metadata?.latency_snapshots;
    const st=number(t.shadow_stake_sol),fee=number(t.entry_protocol_fee_rate);
    const originalPnl=number(t.net_pnl_sol);
    const exitTs=Date.parse(String(t.exit_ts||""));
    const observedExitTs=Date.parse(String(exit?.observed_ts||""));
    if(!Array.isArray(snapshots)||!(st>0)||!(fee>=0&&fee<1)||!Number.isFinite(originalPnl)||
      exit?.execution_status!=="SHADOW_OBSERVED_RESERVES"||
      !(Number(exit?.token_decimals_assumed)===6)||!Number.isFinite(exitTs)||
      !Number.isFinite(observedExitTs)||Math.abs(exitTs-observedExitTs)>1000)continue;
    const outSol=number(exit?.v_sol_raw),outTokens=number(exit?.v_tokens_raw);
    const pair=[];
    for(const delay of DELAYS_MS){
      const aPoint=a.points?.find(x=>x.delay_ms===delay);
      const snap=snapshots.find(x=>number(x?.target_delay_ms)===delay);
      if(aPoint?.status!=="CURVE_EXIT_REPLAY_SCENARIO"||
        snap?.status!=="MODELED_QUOTE_FROM_OBSERVED_RESERVES"||
        !(number(snap.delay_ms)>=delay) || !Number.isFinite(Date.parse(String(snap.observed_ts||""))) ||
        Date.parse(snap.observed_ts)>observedExitTs)continue;
      const inSol=number(snap.v_sol_raw),inTokens=number(snap.v_tokens_raw);
      const baseline=modelCurve(st,fee,inSol,inTokens,outSol,outTokens);
      if(!baseline||!Number.isFinite(number(aPoint.approximate_pnl_sol))||
        Math.abs(baseline.curveNetPnl-number(aPoint.approximate_pnl_sol))>1e-7)continue;
      if(delay===0 && Math.abs(baseline.curveNetPnl-originalPnl)>1e-7)continue;
      pair.push({delay,inSol,inTokens,actual_delay_ms:number(snap.delay_ms)});
    }
    // Only count as a usable trade if the zero-delay baseline reproduces the persisted P/L.
    if(!pair.some(x=>x.delay===0))continue;
    usable.push({fee,outSol,outTokens,id:String(t.id||""),snapshots:pair});
  }
  const samples=[];
  for(const stake_sol of SIZE_SOL){
    for(const target_delay_ms of DELAYS_MS){
      const observations=[];
      for(const trade of usable){
        const snap=trade.snapshots.find(s=>s.delay===target_delay_ms);
        if(!snap)continue;
        const modeled=modelCurve(stake_sol,trade.fee,snap.inSol,snap.inTokens,trade.outSol,trade.outTokens);
        if(modeled)observations.push({...modeled,actual_delay_ms:snap.actual_delay_ms});
      }
      const rows=feeProfiles.map(p=>{
        const costs=observations.map(x=>{
          const provider=p.buy_sell_provider_fraction*(stake_sol+x.grossOut);
          // This is two transactions with one base fee and hypothetical priority per side.
          const network=2*(BASE_FEE_EACH_SOL+p.priority_each_sol);
          return x.curveNetPnl-provider-network;
        });
        return {route_id:p.id,estimated_pnl_sol:costs.length?sum(costs):null,
          estimated_wins:costs.filter(v=>v>0).length,
          breakeven_win_rate_required:null,
          estimated_total_cost_sol:observations.length?
            sum(observations.map((x,i)=>x.curveNetPnl-costs[i])):null};
      });
      samples.push({stake_sol,target_delay_ms,
        observed_count:observations.length,
        eligible_total:usable.length,
        missing_count:usable.length-observations.length,
        max_concurrent_positions_NOT_MODELED:true,
        curve_only_pnl_sol:observations.length?sum(observations.map(x=>x.curveNetPnl)):null,
        median_actual_delay_ms:observations.length?(()=>{
          const sorted=observations.map(x=>x.actual_delay_ms).sort((a,b)=>a-b);
          return sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2]+sorted[sorted.length/2-1])/2;
        })():null,
        route_scenarios:rows
      });
    }
  }
  return {status:"STAKE_SIZE_SENSITIVITY_SHADOW_ONLY",assumed_buy_sell_fee_on_curve:0.0125,
    stake_sizes_sol:[...SIZE_SOL],delays_ms:[...DELAYS_MS],
    usable_original_trades:usable.length,rows:samples,
    notes:[
      "Re-quotes historical observed entry and original exit reserves; NO new exit-trigger replay.",
      "Nominal 50ms uses next real tick at/after target, not an executed fill at exactly 50ms.",
      "0.01/0.02/0.05/0.1 SOL stakes do not represent a safe investment size.",
      "Changes stake and curve price impact; does not assume linear P/L.",
      "Route priority fees are assumptions, not measured. Jito, rent, failures, RPC, data feed costs omitted.",
      "No transaction with money was sent. No bankroll or concurrent-position guarantee."
    ],
    real_execution_enabled:false};
}
