// Read-only Phase 2 evidence inventory. Thresholds are RESEARCH PLANNING TARGETS,
// not proof of statistical significance, nor permission to enable trading.
const RESEARCH_TARGETS=Object.freeze({closed:100,wallets:3,calendar_days:3,
  reserve_tapes:30,retriggered_exits:20,cost_complete:100,delayed_samples:30});
const isFiniteNumber=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v));
const n=v=>isFiniteNumber(v)?Number(v):null;
function distinctDay(v){const ts=Date.parse(String(v||""));return Number.isFinite(ts)?new Date(ts).toISOString().slice(0,10):null;}
export function auditPhaseTwoEvidence(rawTrades,analyzedTrades,economicAudit,delayedReplay){
  if(!Array.isArray(rawTrades)||!Array.isArray(analyzedTrades))throw new TypeError("Expected trade rows and analytics");
  const byId=new Map(analyzedTrades.map(x=>[String(x?.trade_id||""),x]));
  const closed=rawTrades.filter(t=>t?.status==="CLOSED");
  const accepted=closed.filter(t=>byId.get(String(t.id||""))?.modeled_exit_ready===true &&
    Number(byId.get(String(t.id||""))?.valid_delay_points||0)>0);
  const wallets=new Set(accepted.map(t=>String(t.wallet||"")).filter(Boolean));
  const days=new Set(accepted.map(t=>distinctDay(t.entry_ts)).filter(Boolean));
  const tapes=closed.filter(t=>{
    const v=t?.metadata?.reserve_tape_v1;
    if(v?.version!=="RESERVE_TAPE_V1"||v?.truncated===true||
      !Array.isArray(v.ticks)||v.ticks.length<2)return false;
    let prevDelay=-1,prevTimestamp=-1;
    return v.ticks.every(x=>{
      const delay=n(x?.delay_ms),sol=n(x?.v_sol_raw),tokens=n(x?.v_tokens_raw);
      const ts=Date.parse(String(x?.observed_ts||""));
      if(delay===null||delay<0||delay<prevDelay||sol===null||sol<=0||
        tokens===null||tokens<=0||!Number.isFinite(ts)||ts<prevTimestamp)return false;
      prevDelay=delay;prevTimestamp=ts;return true;
    });
  }).length;
  const complete=closed.filter(t=>t.cost_model_status==="COMPLETE").length;
  const delay50=economicAudit?.scenario_delays?.find?.(x=>x?.target_delay_ms===50);
  const delayedN=Number(delay50?.observed_count||0);
  const route=delay50?.profiles?.find?.(x=>x?.id==="LOCAL_PRIORITY_50K");
  const delayedPnL=n(route?.estimated_pnl_sol);
  const triggered=Number(delayedReplay?.summary?.find?.(x=>x?.target_delay_ms===50)?.observed_exit_count||0);
  const checks=[
    {id:"CLOSED_SAMPLE",label:"Trades SHADOW auditáveis",observed:accepted.length,target:RESEARCH_TARGETS.closed},
    {id:"WALLET_DIVERSITY",label:"Wallets com trade auditável",observed:wallets.size,target:RESEARCH_TARGETS.wallets},
    {id:"DAY_DIVERSITY",label:"Dias UTC independentes na amostra",observed:days.size,target:RESEARCH_TARGETS.calendar_days},
    {id:"OBSERVED_TAPES",label:"Trades com trilha de reservas válida",observed:tapes,target:RESEARCH_TARGETS.reserve_tapes},
    {id:"RETRIGGER_EXIT",label:"Saídas reacionadas por ticks observados (50 ms alvo)",observed:triggered,target:RESEARCH_TARGETS.retriggered_exits},
    {id:"FULL_COSTS",label:"Trades com custos declarados completos",observed:complete,target:RESEARCH_TARGETS.cost_complete},
    {id:"DELAYED_QUOTE_SAMPLE",label:"Trades com cotação posterior ao alvo 50 ms",observed:delayedN,target:RESEARCH_TARGETS.delayed_samples}
  ].map(x=>({...x,status:x.observed>=x.target?"TARGET_MET":"INSUFFICIENT",target_type:"RESEARCH_PLANNING_ONLY"}));
  const blockers=checks.filter(x=>x.status!=="TARGET_MET").map(x=>x.id);
  const adverseSample=delayedN>0&&delayedPnL!==null&&delayedPnL<=0;
  if(adverseSample)blockers.push("DELAYED_LOCAL_COST_SCENARIO_NOT_POSITIVE");
  // Cost status is a database label, not proof of a route quote or a chain-confirmed fill.
  // A research gate NEVER signs, enables or promotes real trading automatically.
  blockers.push("NO_EXECUTABLE_FILL_EVIDENCE");
  return {
    status:"PHASE_2_INCOMPLETE",phase:"PULSE_SHADOW_ECONOMIC_VALIDATION",
    checked_closed:closed.length,checked_auditable:accepted.length,
    report_window_limit:100,thresholds_are_scientific_proof:false,
    criteria:checks,blockers,
    delay_50ms:{observed_quotes:delayedN,median_observed_ms:n(delay50?.median_observed_delay_ms),
      local_assumed_pnl_sol:delayedPnL,cohort:"ONLY_DELAY_QUOTES_WITH_RESERVE_EXIT",economic_risk:adverseSample?"ADVERSE_MODELED_SAMPLE":"UNVALIDATED"},
    all_research_targets_met:checks.every(x=>x.status==="TARGET_MET"),
    stage2_completed:false,approved_for_real_money:false,real_trades_placed:false,
    scope_warning:"Targets are provisional data-collection milestones, not significance or proven edge. History is restricted to 100 most recent trades. Delayed sample uses original exit tick and unmeasured fees. Never auto-enable trading."
  };
}
