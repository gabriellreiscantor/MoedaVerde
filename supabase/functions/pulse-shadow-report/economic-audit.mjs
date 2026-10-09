// READ-ONLY offline research. No quotes or fees here are real executions.
// Pump.fun 1.25% buy/sell curve fees and modeled price impact ALREADY included
// in original_partial_pnl_sol and analyze(...).points; never debit them again.
const DELAYS = Object.freeze([0,50,100,250,500,1000,2000]);
const BASE_SOL_PER_SIGNATURE = 5000/1e9; // solana.com/docs/core/fees
const valid = v => v!==null && v!==undefined && v!=="" && Number.isFinite(Number(v));
const median = xs => { if(!xs.length)return null;const a=[...xs].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2; };
const profiles = Object.freeze([
  {id:"BASE_NETWORK_ONLY",label:"Rede base mínima (não garante prioridade)",provider_fee_pct_each_leg:0,priority_sol_each_leg:0,jito_tip_sol_each_leg:0},
  {id:"LOCAL_PRIORITY_50K",label:"PumpPortal Local + prioridade hipotética",provider_fee_pct_each_leg:0.5,priority_sol_each_leg:0.00005,jito_tip_sol_each_leg:0},
  {id:"LOCAL_PRIORITY_JITO",label:"PumpPortal Local + prioridade e Jito hipotéticos",provider_fee_pct_each_leg:0.5,priority_sol_each_leg:0.00005,jito_tip_sol_each_leg:0.00001},
  {id:"LIGHTNING_PRIORITY_50K",label:"PumpPortal Lightning + prioridade hipotética",provider_fee_pct_each_leg:1,priority_sol_each_leg:0.00005,jito_tip_sol_each_leg:0}
]);
export function auditShadowEconomics(rawTrades,analyzedTrades) {
  if(!Array.isArray(rawTrades)||!Array.isArray(analyzedTrades))throw new TypeError("Rows and analyzed trades required");
  const rows = new Map(analyzedTrades.map(r=>[String(r?.trade_id||""),r]));
  const qualified = [];
  for(const t of rawTrades){
    const a=rows.get(String(t?.id||""));
    if(!a?.modeled_exit_ready || a?.status!=="CLOSED")continue;
    const meta=t?.metadata && typeof t.metadata==="object"?t.metadata:{};
    const snapshots=Array.isArray(meta.latency_snapshots)?meta.latency_snapshots:[];
    const stake=Number(t.shadow_stake_sol);
    const pnl0=Number(t.net_pnl_sol);
    const base0=a.points?.find(x=>x.delay_ms===0);
    // Reject incompatible/changed model instead of double counting or inventing fees.
    if(!(stake>0) || !valid(t.net_pnl_sol) ||
      base0?.status!=="CURVE_EXIT_REPLAY_SCENARIO" ||
      !valid(base0.approximate_pnl_sol) ||
      Math.abs(Number(base0.approximate_pnl_sol)-pnl0)>1e-7)continue;
    qualified.push({stake,pnl0,snapshots,points:a.points,signal:String(t.signal_signature||""),
      id:String(t.id||""),wallet:String(t.wallet||""),mint:String(t.mint||"")});
  }
  const results = [];
  const detail = new Map();
  for(const ms of DELAYS){
    const samples=[];
    for(const t of qualified){
      const p=t.points.find(x=>x.delay_ms===ms);
      if(p?.status!=="CURVE_EXIT_REPLAY_SCENARIO"||!valid(p.approximate_pnl_sol)||
        !valid(p.modeled_gross_exit_sol))continue;
      const source=t.snapshots.find(x=>Number(x?.target_delay_ms)===ms);
      // Point must be backed by real observed reserves, and actual lag measured.
      if(source?.status!=="MODELED_QUOTE_FROM_OBSERVED_RESERVES"||
        !valid(source.delay_ms)||Number(source.delay_ms)<ms ||
        !Number.isFinite(Date.parse(String(source.observed_ts||""))))continue;
      samples.push({id:t.id,stake:t.stake,original_pnl_sol:t.pnl0,
        approximate_pnl_sol:Number(p.approximate_pnl_sol),
        gross_proceeds_sol:Number(p.modeled_gross_exit_sol),
        actual_observed_delay_ms:Number(source.delay_ms)});
    }
    detail.set(ms,samples);
    const sum=xs=>xs.reduce((a,x)=>a+x,0);
    const p0=sum(samples.map(x=>x.original_pnl_sol));
    const modeled=sum(samples.map(x=>x.approximate_pnl_sol));
    const profilesOut=profiles.map(route=>{
      const feeBreakdown=samples.map(t=>{
        const provider=t.stake*route.provider_fee_pct_each_leg/100+
          t.gross_proceeds_sol*route.provider_fee_pct_each_leg/100;
        const network=2*(BASE_SOL_PER_SIGNATURE+route.priority_sol_each_leg+route.jito_tip_sol_each_leg);
        return {provider,network,total:provider+network,remaining:t.approximate_pnl_sol-provider-network};
      });
      return {id:route.id,n:samples.length,estimated_extra_fees_sol:samples.length?sum(feeBreakdown.map(x=>x.total)):null,
        estimated_pnl_sol:samples.length?sum(feeBreakdown.map(x=>x.remaining)):null,
        estimated_wins:samples.length?feeBreakdown.filter(x=>x.remaining>0).length:0};
    });
    results.push({target_delay_ms:ms,eligible_total:qualified.length,observed_count:samples.length,
      missing_count:qualified.length-samples.length,
      median_observed_delay_ms:median(samples.map(x=>x.actual_observed_delay_ms)),
      average_observed_delay_ms:samples.length?sum(samples.map(x=>x.actual_observed_delay_ms))/samples.length:null,
      comparable_original_pnl_sol:samples.length?p0:null,
      delayed_same_exit_pnl_sol:samples.length?modeled:null,
      delayed_wins:samples.filter(x=>x.approximate_pnl_sol>0).length,
      original_wins:samples.filter(x=>x.original_pnl_sol>0).length,
      profiles:profilesOut});
  }
  // Compare all supported delay profiles on the same SUBSET, never +n vs another n.
  const rows50=detail.get(50)||[];
  const flips50=rows50.filter(x=>x.original_pnl_sol>0&&x.approximate_pnl_sol<=0).length;
  return {
    status:"RESEARCH_SCENARIOS_NOT_EXECUTABLE_PNL",eligible_closed_trades:qualified.length,
    sample_scope:"MOST_RECENT_100_TRADES_PER_AUTHENTICATED_USER",
    already_in_baseline:{pump_curve_buy_fee_pct:1.25,pump_curve_sell_fee_pct:1.25,
      included_price_impact:true,other_network_fees_included:false},
    route_profiles:profiles.map(x=>({...x,network_base_sol_each_leg:BASE_SOL_PER_SIGNATURE,
      measured_market_fee:false,assumption_only:true})),
    scenario_delays:results,
    win_to_loss_50ms:flips50,
    risk_notes:[
      "Same original exit tick, NOT a new exit-rule replay; cannot infer executable profit.",
      "Nominal target delay is not actual execution delay; sparse observations may occur much later.",
      "Missing delayed observations are NOT zero profit nor losses; analysis suffers selection bias.",
      "Pump.fun 1.25% curve buy/sell fees and curve impact are ALREADY included; never double-count.",
      "PumpPortal Local/Lightning provider fee percentages apply ONLY if those routes are used.",
      "Priority fees and Jito tips are explicit hypothetical stress assumptions, NOT measured rates.",
      "Excludes failed transactions, token accounts/rent, RPC/data subscription, adverse selection, block inclusion, token decimals verification and real liquidity/route execution."
    ],
    complete_costs:false,real_orders_placed:false,eligible_wallets:new Set(qualified.map(x=>x.wallet)).size,
    eligible_mints:new Set(qualified.map(x=>x.mint)).size
  };
}
