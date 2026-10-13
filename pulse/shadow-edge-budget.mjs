// Economic break-even of persisted CLOSED SHADOW trades, read-only.
// Already-modeled curve entry/exit fees MUST NOT be charged twice.
// Extra round-trip costs are UNKNOWN; the two stress amounts below are
// hypothetical incremental expenses, not measured network fees or realized P/L.
export const SHADOW_EDGE_BUDGET_LIMIT=100;
export const EXTRA_COST_STRESS_SOL=Object.freeze([0.001,0.002]);
const number=(v)=>v===null||v===undefined||v===""?null:Number(v);
function summarize(trades,label){
 const n=trades.length;
 const sum=trades.reduce((a,t)=>a+Number(t.net_pnl_sol),0);
 const wins=trades.filter(t=>Number(t.net_pnl_sol)>0).length;
 const losses=trades.filter(t=>Number(t.net_pnl_sol)<0).length;
 const incomplete=trades.filter(t=>t.cost_model_status!=="COMPLETE").length;
 const days=new Set(trades.map(t=>new Date(t.entry_ts).toISOString().slice(0,10)));
 const uniqueWallets=new Set(trades.map(t=>t.wallet)).size;
 const uniqueMints=new Set(trades.map(t=>t.mint)).size;
 return {
  label,trades:n,wins,losses,flat:n-wins-losses,
  modeledNetSol:sum,meanModeledNetSol:sum/n,
  breakEvenExtraCostPerTradeSol:sum>0?sum/n:null,
  partialCostTrades:incomplete,uniqueWallets,uniqueMints,entryUtcDays:days.size,
  stress:EXTRA_COST_STRESS_SOL.map(extraCostSol=>({
   extraCostSol,modeledNetAfterExtraSol:sum-n*extraCostSol,
   sign:sum-n*extraCostSol>0?"POSITIVE_MODEL":
    sum-n*extraCostSol<0?"NEGATIVE_MODEL":"ZERO_MODEL"
  }))
 };
}
export function buildShadowEdgeBudget({trades=[],complete=true}={}){
 if(!complete||!Array.isArray(trades)||trades.length>=SHADOW_EDGE_BUDGET_LIMIT)
  return {status:"DATA_UNAVAILABLE",reason:"SOURCE_INCOMPLETE",groups:[],approvedForTrading:false};
 const closed=trades.filter(t=>t?.status==="CLOSED");
 if(!closed.length)return {status:"NO_CLOSED_SAMPLE",groups:[],approvedForTrading:false};
 const seen=new Set();
 for(const t of closed){
  const pnl=number(t.net_pnl_sol),stake=number(t.shadow_stake_sol),
   timestamp=Date.parse(t.entry_ts||"");
  if(typeof t.signal_signature!=="string"||!t.signal_signature||
     seen.has(t.signal_signature)||!Number.isFinite(pnl)||
     !Number.isFinite(stake)||stake<=0||!Number.isFinite(timestamp)||
     typeof t.wallet!=="string"||!t.wallet||
     typeof t.mint!=="string"||!t.mint||
     typeof t.exit_rule_version!=="string"||!t.exit_rule_version||
     typeof t.cost_model_status!=="string"||!t.cost_model_status)
   return {status:"DATA_UNAVAILABLE",reason:"INVALID_OR_DUPLICATED_CLOSED_TRADE",groups:[],approvedForTrading:false};
  seen.add(t.signal_signature);
 }
 const versions=[...new Set(closed.map(t=>t.exit_rule_version))].sort();
 return {
  status:"MODELED_ONLY",version:"SHADOW_EDGE_BUDGET_V1",
  groups:[summarize(closed,"TODOS"),...versions.map(v=>summarize(closed.filter(t=>t.exit_rule_version===v),v))],
  approvedForTrading:false,
  caveat:"Resultado SHADOW inclui custos já modelados na curva; cenários cobram SOMENTE custo adicional por entrada+saída, sem preço executável, prioridade/Jito/roteamento/falhas comprovados. V1 e V2 têm coortes diferentes; comparação não estabelece superioridade causal. O saldo pode mudar ao ampliar amostra."
 };
}
