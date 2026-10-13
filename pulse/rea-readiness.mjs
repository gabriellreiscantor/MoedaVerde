// REA 10-point readiness ledger: read-only, conservative, never an entry gate.
// REA field research establishes questions/risks, not executable prices or fills.
// For this report, "partial" means SOME observational evidence, never approval.
const NOT_PROVEN="NAO_COMPROVADO",PARTIAL="PARCIAL";
const eligible=(s)=>s?.baseline_valid===true&&s?.signal_eligible_for_followup===true&&
  s?.token_subscription_requested===true&&s?.executable_fill===false;
const verified=(p)=>p?.status==="PROSPECTIVE_SPARSE_TAPE_VERIFIED"&&
 p?.provider_connected===true&&
 p?.feed_event_persistence?.status==="VERIFIED_EVENT_ROWS"&&
 p.feed_event_persistence.missing_event_count!=null&&
 Number(p.feed_event_persistence.missing_event_count)===0;
const gate=(id,label,status,detail)=>({id,label,status,detail});
export const REA_AUDIT_VERSION="REA_READINESS_OBSERVATIONAL_V1";

export function buildReaReadinessAudit({ranking,tapes=[],shadowTrades=[]}={}){
 if(ranking?.status!=="RESEARCH_ONLY"||!Array.isArray(tapes)||!Array.isArray(shadowTrades))
  return {status:"DATA_UNAVAILABLE",reason:"MISSING_VERIFIED_RESEARCH",gates:[],metrics:null,approvedForTrading:false};
 const prospective=tapes.filter(r=>r?.provider_status?.probe_mode==="PROSPECTIVE_OTHER_WALLET_TAPE");
 let verifiedWindows=0,unverifiedAckWindows=0,verifiedPersistedWindows=0;
 const eligibleDays=new Set();
 for(const row of prospective){
  const p=row.provider_status.prospective_tape;
  if(!verified(p))continue;
  verifiedWindows++;
  verifiedPersistedWindows++;
  // An ACK flag of false/absent is NOT positive proof of a subscription.
  if(p.subscription_ack_not_verified!==false)unverifiedAckWindows++;
  for(const s of Array.isArray(p.followups)?p.followups:[]){
   const ts=Date.parse(s?.signal_received_ts||"");
   if(eligible(s)&&Number.isFinite(ts))eligibleDays.add(new Date(ts).toISOString().slice(0,10));
  }
 }
 const rows=ranking.rows||[];
 const metrics={
  prospectiveWindows:prospective.length,verifiedWindows,
  incompleteWindows:prospective.length-verifiedWindows,
  persistedVerifiedWindows:verifiedPersistedWindows,
  unverifiedAckWindows,
  confirmedSubscriptionAckWindows:0, // no independently authenticated server ACK in these sources
  eligibleSignals:rows.reduce((n,r)=>n+(r.copyability?.sampledSignals||0),0),
  excludedSignals:rows.reduce((n,r)=>n+(r.copyability?.excludedSignals||0),0),
  independentTradeMarks:rows.reduce((n,r)=>n+(r.marks5||0)+(r.marks15||0)+(r.marks30||0),0),
  eligibleUtcDays:eligibleDays.size,
  shadowClosed:shadowTrades.filter(t=>t?.status==="CLOSED").length,
  shadowCostPartial:shadowTrades.filter(t=>t?.status==="CLOSED"&&t.cost_model_status!=="COMPLETE").length,
  executableFillsVerified:0,independentArrivalQuotesVerified:0
 };
 const hasSignals=metrics.eligibleSignals>0;
 const gates=[
  gate("IDENTIDADE","Identidade da operação",hasSignals?PARTIAL:NOT_PROVEN,
   "Assinaturas observadas; índice da operação, mint, venue e quote não reconciliados com execução on-chain."),
  gate("COBERTURA","Cobertura e ACK do feed",verifiedWindows>0?PARTIAL:NOT_PROVEN,
   "Persistência local verificada em algumas janelas; ACK servidor por subscription, perdas e universo de mercado não comprovados."),
  gate("RELOGIOS","Relógios e latência",NOT_PROVEN,
   "Timestamp de recepção não estabelece emissão, drift entre clocks, inclusão on-chain nem latência de execução."),
  gate("ENTRADA","Cotação de entrada executável",NOT_PROVEN,
   "Marcas de trades de outras wallets não são cotação de compra para nosso tamanho e instante de chegada."),
  gate("SAIDA","Cotação e trajetória da saída",NOT_PROVEN,
   "Não há prova de cotação vendável e trajetória completa pós-entrada para a posição própria."),
  gate("CUSTOS","Custos integrais",metrics.shadowClosed>0?PARTIAL:NOT_PROVEN,
   "Trades SHADOW possuem modelagem; rede, prioridade, slippage executável e falhas não foram reconciliados."),
  gate("CONTINUIDADE","Serviço contínuo, gaps e recuperação",NOT_PROVEN,
   "Janelas verificadas não demonstram host 24/7, replay pós-falha, ACK e ausência de lacunas de feed."),
  gate("CAPITAL","Capital, limites e reconciliação",metrics.shadowClosed>0?PARTIAL:NOT_PROVEN,
   "Há simulação de trades, mas capital/ordens/settlement de operações reais não foram reconciliados."),
  gate("PROSPECTIVO","Coorte e repetição prospectiva",hasSignals?PARTIAL:NOT_PROVEN,
   "Há sinais prospectivos, porém são poucos dias e não há validação independente fora da seleção."),
  gate("EDGE","Vantagem líquida comprovada",NOT_PROVEN,
   "Sem fills executáveis e custos completos, não há edge líquido estatisticamente comprovado.")
 ];
 return {status:"RESEARCH_ONLY",version:REA_AUDIT_VERSION,metrics,gates,
  satisfied:gates.filter(g=>g.status==="COMPROVADO").length,
  partial:gates.filter(g=>g.status===PARTIAL).length,
  approvedForTrading:false,
  disclosure:"REA é referência de investigação, não certificação. 0/10 comprovados NÃO é previsão financeira; todos os gates requerem prova independente. Markout e SHADOW não são fills."};
}
