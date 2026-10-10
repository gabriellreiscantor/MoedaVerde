// Read-only breakdown of the recorded SHADOW curve model vs extra assumed
// transaction costs. Never treats quotes or model fees as executed on-chain.
const n=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))?Number(v):null;
const sum=(rows,k)=>rows.reduce((s,x)=>s+x[k],0);
const RATE_LOCAL=0.005,BASE_PER_LEG=0.000005,PRIORITY_PER_LEG=0.00005;
export function auditCostLedger(rawTrades=[]){
 if(!Array.isArray(rawTrades))throw new TypeError("Expected trade rows");
 const closed=rawTrades.filter(t=>t?.status==="CLOSED");
 const evaluated=[];let missing=0,mismatch=0;
 for(const t of closed){
  const stake=n(t.shadow_stake_sol),rate=n(t.entry_protocol_fee_rate),
    buy=n(t.entry_protocol_fee_sol),gross=n(t.exit_gross_proceeds_sol),
    sell=n(t.exit_protocol_fee_sol),pnl=n(t.net_pnl_sol);
  if(stake===null||rate===null||buy===null||gross===null||sell===null||pnl===null||
     !(stake>0&&rate>=0&&rate<1&&buy>=0&&gross>0&&sell>=0)){missing++;continue;}
  const tolerance=1e-7;
  if(Math.abs(buy-stake*rate)>tolerance||
     Math.abs(sell-gross*rate)>tolerance||
     Math.abs(pnl-(gross-sell-stake))>tolerance){mismatch++;continue;}
  const providerExtra=RATE_LOCAL*(stake+gross);
  const networkExtra=2*(BASE_PER_LEG+PRIORITY_PER_LEG);
  evaluated.push({curve_buy:buy,curve_sell:sell,curve_pnl:pnl,
    assumed_provider:providerExtra,assumed_network:networkExtra,
    assumed_extra:providerExtra+networkExtra,
    local_scenario_pnl:pnl-providerExtra-networkExtra});
 }
 const count=evaluated.length;
 return {
  status:"PARTIAL_SHADOW_COST_LEDGER",history_window_limit:100,
  closed_count:closed.length,reconciled_curve_trades:count,
  missing_component_trades:missing,reconciliation_failed_trades:mismatch,
  stored_cost_status_partial:closed.filter(t=>t.cost_model_status==="PARTIAL").length,
  stored_cost_status_complete:closed.filter(t=>t.cost_model_status==="COMPLETE").length,
  recorded_model:{
   classification:"RECORDED_IN_SHADOW_MODEL_NOT_ONCHAIN_PAID",
   buy_curve_fee_sol:count?sum(evaluated,"curve_buy"):null,
   sell_curve_fee_sol:count?sum(evaluated,"curve_sell"):null,
   curve_fee_total_sol:count?sum(evaluated,"curve_buy")+sum(evaluated,"curve_sell"):null,
   original_partial_pnl_sol:count?sum(evaluated,"curve_pnl"):null,
   buy_and_sell_curve_fee_already_in_pnl:true,price_impact_already_in_pnl:true
  },
  hypothetical_route:{
   classification:"ASSUMED_NOT_MEASURED",
   scenario:"LOCAL_PRIORITY_50K",
   local_provider_fee_fraction_per_leg:RATE_LOCAL,
   network_base_sol_each_leg:BASE_PER_LEG,
   priority_sol_each_leg:PRIORITY_PER_LEG,
   extra_provider_fee_sol:count?sum(evaluated,"assumed_provider"):null,
   extra_network_priority_sol:count?sum(evaluated,"assumed_network"):null,
   extra_total_sol:count?sum(evaluated,"assumed_extra"):null,
   after_extra_cost_pnl_sol:count?sum(evaluated,"local_scenario_pnl"):null
  },
  unmeasured_real_world_costs:[
   "actual route/aggregator fees","actual priority fee and Jito tips",
   "failed transactions and retries","token accounts and rent",
   "RPC/data subscriptions","block inclusion and slippage","MEV/adverse selection"
  ],
  traceable_costs_paid_onchain:false,cost_model_complete:false,
  real_execution_enabled:false,
  note:"35 historical shadow trades may reconcile the CURVE MODEL while none has full real execution costs. Hypothetical extra costs are deducted only once; do not sum fee totals into original P/L again. Excluded trades do not become zero P/L."
 };
}
