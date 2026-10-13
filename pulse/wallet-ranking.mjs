// Read-only wallet research priority. NOT a profitability score, entry gate,
// registry classification, order execution mechanism or investment advice.
// Scan recurrence != independent outcomes; trade-derived marks != fills.
const nonnegative=(v)=>Number.isFinite(Number(v))&&Number(v)>=0?Number(v):0;
const validAddress=(v)=>typeof v==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);
export const WALLET_RANKING_VERSION="RESEARCH_PRIORITY_V1";
export const WALLET_RANKING_ROLLUP_LIMIT=500;
export const WALLET_RANKING_TAPE_LIMIT=80;
export const WALLET_RANKING_SHADOW_LIMIT=500;

export function buildWalletResearchRanking({
 rollups=[],wallets=[],tapes=[],shadowTrades=[],asOf=Date.now(),complete=true
}={}){
 if(!complete||![rollups,wallets,tapes,shadowTrades].every(Array.isArray)||
    rollups.length>=WALLET_RANKING_ROLLUP_LIMIT||
    tapes.length>=WALLET_RANKING_TAPE_LIMIT||
    shadowTrades.length>=WALLET_RANKING_SHADOW_LIMIT)
  return {status:"DATA_UNAVAILABLE",reason:"INCOMPLETE_SOURCE",rows:[],totals:null};
 const map=new Map();
 const acquire=(address)=>{
   if(!validAddress(address))return null;
   if(!map.has(address))map.set(address,{
    address,alias:null,registryCategory:null,registryEnabled:false,
    scanCount:0,distinctMints:0,scannerBuys:0,scannerVolumeSol:0,
    lastSeenAt:null,qualified:"ONE_SCAN_ONLY",
    signalIds:new Set(),markIds:new Set(),marks5:0,marks15:0,marks30:0,
    sampledSignals:new Set(),excludedSignals:new Set(),sampledDays:new Set(),unverifiedAckSignals:new Set(),
    observedMarkouts:{5000:[],15000:[],30000:[]},
    observedLatenessByTarget:{5000:[],15000:[],30000:[]},
    observedLatenessMs:[],
    positiveMarks:0,negativeMarks:0,worstMarkoutPct:null,
    shadowCount:0,costIncomplete:0
   });
   return map.get(address);
 };
 for(const w of wallets){
  const r=acquire(w?.address);if(!r)continue;
  r.alias=typeof w.alias==="string"?w.alias:null;
  r.registryCategory=String(w.category||"");
  r.registryEnabled=w.enabled===true;
 }
 for(const w of rollups){
  const r=acquire(w?.address);if(!r)continue;
  r.scanCount=nonnegative(w.scan_count);
  r.distinctMints=nonnegative(w.distinct_mints);
  r.scannerBuys=nonnegative(w.buy_count_total);
  r.scannerVolumeSol=nonnegative(w.buy_sol_total);
  r.lastSeenAt=w.last_seen_at||null;
  r.qualified=String(w.qualification||"ONE_SCAN_ONLY");
 }
 // Only authenticated, persistence-verified prospective windows contribute to
 // observed markout rates. An incomplete window remains visible as an EXCLUSION,
 // not a zero-return or an eligible observed signal.
 for(const record of tapes){
  if(record?.provider_status?.probe_mode!=="PROSPECTIVE_OTHER_WALLET_TAPE")continue;
  const tape=record.provider_status.prospective_tape;
  if(!Array.isArray(tape?.followups))continue;
  const persistence=tape.feed_event_persistence;
  const verifiedWindow=tape.status==="PROSPECTIVE_SPARSE_TAPE_VERIFIED"&&
   tape.provider_connected===true&&
   persistence?.status==="VERIFIED_EVENT_ROWS"&&
   persistence.missing_event_count!=null&&Number(persistence.missing_event_count)===0;
  for(const sample of tape.followups){
   const r=acquire(sample?.wallet);
   if(!r||typeof sample.signal_signature!=="string"||!sample.signal_signature)continue;
   const signalTs=Date.parse(sample.signal_received_ts||"");
   if(!Number.isFinite(signalTs))continue;
   if(!verifiedWindow||sample.baseline_valid!==true||
      sample.executable_fill!==false||
      sample.signal_eligible_for_followup!==true||
      sample.token_subscription_requested!==true){
    r.excludedSignals.add(sample.signal_signature);
    continue;
   }
   // Verified eligible baselines remain denominators even if every target is censored.
   r.sampledSignals.add(sample.signal_signature);
   r.sampledDays.add(new Date(signalTs).toISOString().slice(0,10));
   if(tape.subscription_ack_not_verified===true)
    r.unverifiedAckSignals.add(sample.signal_signature);
   for(const mark of Array.isArray(sample.followups)?sample.followups:[]){
    const delay=Number(mark?.target_delay_ms);
    const pct=Number(mark?.markout_pct);
    if(![5000,15000,30000].includes(delay)||
       mark?.status!=="OBSERVED_OTHER_WALLET_TRADE"||
       mark?.execution_proven!==false||!Number.isFinite(pct)||
       mark?.markout_pct==null||
       typeof mark.observed_signature!=="string"||!mark.observed_signature||
       mark.observed_signature===sample.signal_signature||
       !validAddress(mark.observed_wallet)||mark.observed_wallet===sample.wallet)continue;
    const markTs=Date.parse(mark.observed_ts||"");
    const observedDelay=Number(mark.observed_delay_ms);
    if(!Number.isFinite(markTs)||!Number.isFinite(observedDelay)||
       observedDelay<delay||observedDelay>delay+10000||
       Math.abs(markTs-signalTs-observedDelay)>50)continue;
    r.signalIds.add(sample.signal_signature);
    const k=sample.signal_signature+":"+delay;
    if(r.markIds.has(k))continue;
    r.markIds.add(k);
    r.observedMarkouts[delay].push(pct);
    r.observedLatenessByTarget[delay].push(observedDelay-delay);
    r.observedLatenessMs.push(observedDelay-delay);
    if(delay===5000)r.marks5++;
    if(delay===15000)r.marks15++;
    if(delay===30000)r.marks30++;
    if(pct>0)r.positiveMarks++;
    if(pct<0)r.negativeMarks++;
    r.worstMarkoutPct=r.worstMarkoutPct==null?pct:Math.min(r.worstMarkoutPct,pct);
   }
  }
 }
 for(const t of shadowTrades){
  if(t?.status!=="CLOSED")continue;
  const r=acquire(t?.wallet);if(!r)continue;
  r.shadowCount++;
  // Gross/net fields refer to a model, not profits realized. Do not add them
  // to priority; partial execution costs invalidate all profitability claims.
  if(t.cost_model_status!=="COMPLETE")r.costIncomplete++;
 }
 const median=(values)=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
 };
 const rows=[...map.values()].map(r=>{
  const recurring=r.scanCount>=2&&r.distinctMints>=2;
  const evidence=r.signalIds.size;
  // Transparent triage priority: variety/repetition/verified observation.
  // This score is NOT predictive, not financial, and never a buy signal.
  const priority=(
    Math.min(r.scanCount,5)*10+
    Math.min(r.distinctMints,5)*3+
    Math.min(evidence,3)*4+
    Math.min(r.marks30,3)*2
  );
  const stage=recurring?(evidence?"RECORRENTE_COM_MARCAS":"RECORRENTE"):
    evidence?"PRECO_OBSERVADO":"AMOSTRA_INICIAL";
  const sampled=r.sampledSignals.size;
  const excludedSignals=[...r.excludedSignals]
   .filter(signature=>!r.sampledSignals.has(signature)).length;
  // Illustrative mathematical haircuts, NOT estimates of network fees,
  // slippage, fill price or trading P/L. Censored targets stay UNKNOWN.
  const stress=(ms,haircutPctPoints)=>{
   const values=r.observedMarkouts[ms];
   const m=median(values);
   return {
    hypotheticalHaircutPctPoints:haircutPctPoints,
    positiveObserved:values.filter(v=>v>haircutPctPoints).length,
    nonPositiveObserved:values.filter(v=>v<=haircutPctPoints).length,
    censored:Math.max(0,sampled-values.length),
    medianObservedAfterHaircutPct:m==null?null:m-haircutPctPoints,
    executable:false,costEstimate:false
   };
  };
  const target=(ms,count)=>({
   observed:count,censored:Math.max(0,sampled-count),
   coveragePct:sampled?100*count/sampled:null,
   medianObservedMarkoutPct:median(r.observedMarkouts[ms]),
   // This is elapsed time after a requested mark, NOT order confirmation latency.
   medianMarkOvershootMs:median(r.observedLatenessByTarget[ms]),
   maxMarkOvershootMs:r.observedLatenessByTarget[ms].length?
    Math.max(...r.observedLatenessByTarget[ms]):null,
   illustrativeFriction:{
    haircut2pp:stress(ms,2),
    haircut5pp:stress(ms,5)
   }
  });
  const copyability={
   status:"NOT_PROVEN",sampledSignals:sampled,excludedSignals,
   signalsWithObservedMark:evidence,
   sampledUtcDays:r.sampledDays.size,missingTargets:Math.max(0,3*sampled-(r.marks5+r.marks15+r.marks30)),
   targets:{ms5:target(5000,r.marks5),ms15:target(15000,r.marks15),ms30:target(30000,r.marks30)},
   medianObservedLatenessMs:median(r.observedLatenessMs),
   unverifiedAckSignalCount:r.unverifiedAckSignals.size,
   executionLatencyStatus:"UNMEASURED",sourceTimestampStatus:"NOT_VALIDATED",
   frictionSensitivityStatus:"ILLUSTRATIVE_ONLY",
   observedDaysSufficientForEdge:false,
   executableFillsProven:0,costsComplete:false
  };
  return {
    address:r.address,alias:r.alias,registryCategory:r.registryCategory,
    registryEnabled:r.registryEnabled,scanCount:r.scanCount,
    distinctMints:r.distinctMints,scannerBuys:r.scannerBuys,
    lastSeenAt:r.lastSeenAt,recurring,stage,priority,
    signalCount:evidence,marks5:r.marks5,marks15:r.marks15,
    marks30:r.marks30,positiveMarks:r.positiveMarks,
    negativeMarks:r.negativeMarks,worstMarkoutPct:r.worstMarkoutPct,
    shadowCount:r.shadowCount,costIncomplete:r.costIncomplete,copyability,
    edgeStatus:"NOT_PROVEN",approvedForTrading:false,
    // No wallet is approved even with many simulated wins.
    blockers:[
      ...(r.scanCount<2?["RECORRENCIA_INSUFICIENTE"]:[]),
      ...(evidence<3?["SINAIS_PROSPECTIVOS_INSUFICIENTES"]:[]),
      ...(r.marks30<3?["MARCA_30S_INSUFICIENTE"]:[]),
      ...(sampled>0&&r.sampledDays.size<3?["DIAS_PROSPECTIVOS_INSUFICIENTES"]:[]),
      ...(r.unverifiedAckSignals.size?["SUBSCRIPTION_ACK_NAO_VERIFICADO"]:[]),
      ...(r.shadowCount&&r.costIncomplete?["CUSTOS_SHADOW_INCOMPLETOS"]:[]),
      "SEM_PRECO_EXECUTAVEL_INDEPENDENTE","SEM_EDGE_LIQUIDO_DEMONSTRADO"
    ]
  };
 }).sort((a,b)=>b.priority-a.priority||
     b.scanCount-a.scanCount||b.signalCount-a.signalCount||
     a.address.localeCompare(b.address));
 return {
  status:"RESEARCH_ONLY",version:WALLET_RANKING_VERSION,rows,
  totals:{
    wallets:rows.length,
    recurrent:rows.filter(r=>r.recurring).length,
    withPriceEvidence:rows.filter(r=>r.signalCount>0).length,
    withShadowSamples:rows.filter(r=>r.shadowCount>0).length,
    approvedForTrading:0
  },
  sourceDisclosure:"Cobertura 5/15/30s = marcas válidas / sinais elegíveis em janelas integralmente verificadas; ausências nessas janelas são censuradas. Janelas incompletas/sem persistência são EXCLUÍDAS e podem gerar viés de seleção. Desvio da marca após alvo NÃO é latência de transação. Descontos ilustrativos de 2 ou 5 pontos percentuais sobre movimentos observados NÃO são taxas medidas, preços executáveis, retornos líquidos, nem previsão de sucesso. Marcas são trades de terceiros. ACK da assinatura, delay on-chain, preço de chegada, custos completos e repetição suficiente em dias distintos não estão comprovados."
 };
}
