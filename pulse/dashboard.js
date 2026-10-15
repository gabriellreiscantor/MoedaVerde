import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import {buildRecurrenceRadar,RADAR_SCAN_LIMIT,RADAR_CANDIDATE_ROWS_LIMIT} from "./recurrence-radar.mjs";
import {buildWalletResearchRanking,WALLET_RANKING_ROLLUP_LIMIT,WALLET_RANKING_TAPE_LIMIT,WALLET_RANKING_SHADOW_LIMIT} from "./wallet-ranking.mjs";
import {buildShadowEdgeBudget,SHADOW_EDGE_BUDGET_LIMIT} from "./shadow-edge-budget.mjs";
import {buildPumpSwapQuoteLab,PUMPSWAP_QUOTE_SAMPLE_LIMIT} from "./pumpswap-quote-lab.mjs";
import { CONFIG } from "../web/config.js";
import {operationalHomeModel,pulseViewFromHash,pulseNavGroup,pulseObservedActivity} from "./home-dashboard.mjs";
import { summarizeShadowCampaign, shouldContinueShadowCampaign, SHADOW_CAMPAIGN_MAX_WINDOWS } from "./shadow-campaign-policy.mjs";
import { TARGETED_SERIES_WINDOWS,TARGETED_SERIES_WINDOW_MS,TARGETED_SERIES_GAP_MS,TARGETED_HISTORY_LIMIT,
  canContinueTargetedSeries,isCurrentTargetedScan,summarizeTargetedHistory } from "./targeted-series.mjs";

const sb = createClient(CONFIG.supabaseUrl, CONFIG.publishableKey, {auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
const el = function(id){ return document.getElementById(id); };
const state = {session:null,timer:null,loading:false,wallets:[],events:[],signals:[],benchmark:null,scan:null,candidates:[],candidateRollup:new Map(),shadowTrades:[],shadowReport:null,shadowReportLoading:false,shadowReportError:null,pumpSwapQuoteLab:null,pumpSwapQuoteBusy:false,independentRoute:null,independentRouteBusy:false,independentRouteReadiness:null,independentRouteReadinessBusy:false,observedWalletBuys:[],observedWalletBuysBusy:false,buyOnlyQuote:null,buyOnlyBusy:false,observedExitQuote:null,observedExitBusy:false,venueResult:null,venueBusy:false,jupiterV2Quote:null,jupiterV2Busy:false,jupiterV2TxPreview:null,jupiterV2TxBusy:false,historicalSellEvidence:null,historicalSellBusy:false,historicalSellLoadedUser:null,researchWallets:[],researchWalletsBusy:false,probeBusy:null,recurrenceRadar:{status:"NOT_LOADED"},walletFollowthrough:null,walletFollowthroughError:null,prospectiveTape:null,prospectiveError:null,targetedObservation:null,targetedHistory:[],targetedSeries:{running:false,stopRequested:false,windows:0,status:""},campaign:{running:false,stopRequested:false,windows:0,passes:0,entries:0,missingQuotes:0,missingStreams:0,exits:0,progress:null,status:"Nenhum lote iniciado.",error:null}};
Object.assign(state,{atomicRoundtrip:null,atomicBusy:false,atomicLoadedUser:null,
 atomicRequest:0,atomicBuysUser:null,atomicWalletsUser:null});
let walletRankingLastFetch=0,walletRankingBusy=false;
const WALLET_RANKING_REFRESH_MS=60000;
const categoryInfo={A:"Validada para shadow copy. É a categoria de maior confiança.",B:"Candidata em teste. Pode gerar PASS em shadow, mas ainda precisa provar consistência.",C:"Somente observação. O Pulse acompanha a wallet, mas não libera PASS.",BLOCKED:"Bloqueada. O motor ignora esta wallet."};

function esc(v){ return String(v == null ? "" : v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }
function short(v,n){ n=n||6; var s=String(v||""); return s.length>n*2+1 ? s.slice(0,n)+"…"+s.slice(-n) : s; }
function fmtMs(v){ var n=Number(v); if(!Number.isFinite(n))return "—"; return n<1?n.toFixed(3)+" ms":n<100?n.toFixed(2)+" ms":Math.round(n)+" ms"; }
function fmtTime(v){ if(!v)return "—"; var d=new Date(v); return Number.isNaN(d.getTime())?"—":d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"}); }
function fmtSol(v,d){var n=Number(v);return Number.isFinite(n)?n.toFixed(d==null?4:d)+" SOL":"—";}
function fmtTiny(v){var n=Number(v);return Number.isFinite(n)?n.toExponential(4):"—";}
function pct(values,p){ var a=values.map(Number).filter(Number.isFinite).sort(function(x,y){return x-y;}); if(!a.length)return null; var i=(a.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i); return lo===hi?a[lo]:a[lo]+(a[hi]-a[lo])*(i-lo); }
function todayIso(){ var d=new Date(); d.setHours(0,0,0,0); return d.toISOString(); }
function pulseToast(message){var t=el("toast");if(!t)return;t.textContent=message;t.classList.remove("hidden");clearTimeout(pulseToast.timer);pulseToast.timer=setTimeout(function(){t.classList.add("hidden");},6500);}
function showAuth(){
 state.researchWallets=[];state.researchWalletsBusy=false;state.jupiterV2TxPreview=null;
 resetAtomicRoundtrip();state.atomicLoadedUser=null;state.atomicBuysUser=null;state.atomicWalletsUser=null;
 const walletSel=el("jupiterV2ResearchWalletSelect"),walletInput=el("jupiterV2TxTaker");
 if(walletSel)walletSel.innerHTML='<option value="">Faça login para escolher uma carteira</option>';
 if(walletInput)walletInput.value="";
 state.independentRouteReadiness=null;state.independentRoute=null;renderIndependentRoute();renderIndependentRouteReadiness(); state.pumpSwapQuoteLab=null; state.campaign.stopRequested=true; state.campaign.progress=null; renderShadowCampaign(); if(state.timer){clearInterval(state.timer);state.timer=null;} el("pulseApp").classList.add("hidden"); el("authGate").classList.remove("hidden"); }
function showApp(){ el("authGate").classList.add("hidden"); el("pulseApp").classList.remove("hidden"); el("userEmail").textContent=state.session&&state.session.user?state.session.user.email:""; }

// Page routing is UI-only. All pre-existing research sections keep their IDs
// and API calls; navigation never invokes a scanner or authorizes real trading.
const pulsePageIds=["home","wallets","shadow","lab","settings","overview","scanner","feed","latency"];
let pilotLastFetchMs=0,pilotBusy=false;
function navigatePulse(view,updateUrl=true){
 const target=pulseViewFromHash("#"+view),group=pulseNavGroup(target);
 for(const id of pulsePageIds){const section=el(id);if(section)section.hidden=id!==target;}
 document.querySelectorAll(".nav,.op-bottomnav .op-nav-link").forEach(function(btn){
  const selected=btn.dataset.target===group;
  btn.classList.toggle("active",selected);
  if(selected)btn.setAttribute("aria-current","page");else btn.removeAttribute("aria-current");
 });
 document.body.dataset.pulseView=target;
 if(updateUrl)window.history.pushState(null,"","#"+target);
 if(target==="shadow"&&state.session?.user?.id){
  void loadHistoricalSellEvidence();void loadAtomicRoundtripResearch({automatic:true});
 }
 window.scrollTo({top:0,behavior:"instant"});
}
async function loadPilotStatus(){
 if(!state.session?.user?.id||pilotBusy||Date.now()-pilotLastFetchMs<60000)return;
 pilotBusy=true;pilotLastFetchMs=Date.now();
 const userId=state.session.user.id;
 try{
  const [r,discovery]=await Promise.all([
   sb.from("pulse_auto_research_pilot")
    .select("enabled,max_attempts,attempts_started,windows_verified,last_result").maybeSingle(),
   sb.from("pulse_auto_discovery_pilot")
    .select("enabled,max_attempts,attempts_started,windows_verified,last_result,last_candidates,last_trades_seen,last_attempt_at,expires_at").maybeSingle()
  ]);
  if(state.session?.user?.id!==userId)return;
  state.opPilot=r.error?null:r.data;
  state.opPilotError=r.error?String(r.error.message||"RLS indisponível"):null;
  state.opDiscovery=discovery.error?null:discovery.data;
  state.opDiscoveryError=discovery.error?String(discovery.error.message||"RLS indisponível"):null;
  renderOperationalHome();
 }catch(e){
  if(state.session?.user?.id===userId){
   state.opPilot=null;state.opPilotError=String(e?.message||"Erro de consulta");
   state.opDiscovery=null;state.opDiscoveryError=String(e?.message||"Erro de consulta");
   renderOperationalHome();
  }
 }finally{pilotBusy=false;}
}
async function loadWalletRanking(){
 if(!state.session?.user?.id||walletRankingBusy||Date.now()-walletRankingLastFetch<WALLET_RANKING_REFRESH_MS)return;
 walletRankingBusy=true;walletRankingLastFetch=Date.now();
 const owner=state.session.user.id;
 try{
  const [rollups,tapes,shadow]=await Promise.all([
   sb.from("pulse_wallet_candidate_rollup")
    .select("address,scan_count,distinct_mints,buy_count_total,buy_sol_total,last_seen_at,qualification")
    .limit(WALLET_RANKING_ROLLUP_LIMIT),
   sb.from("pulse_feed_benchmarks").select("provider_status")
    .contains("provider_status",{probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE"})
    .order("created_at",{ascending:false}).limit(WALLET_RANKING_TAPE_LIMIT),
   sb.from("pulse_shadow_trades").select("wallet,status,cost_model_status")
    .eq("status","CLOSED").limit(WALLET_RANKING_SHADOW_LIMIT)
  ]);
  if(state.session?.user?.id!==owner)return;
  if(rollups.error||tapes.error||shadow.error)throw new Error("RESEARCH_SOURCES_UNAVAILABLE");
  state.walletRanking=buildWalletResearchRanking({
   rollups:rollups.data||[],wallets:state.wallets,
   tapes:tapes.data||[],shadowTrades:shadow.data||[]
  });
  renderWalletRanking();
 }catch(error){
  if(state.session?.user?.id===owner){
   state.walletRanking={status:"DATA_UNAVAILABLE",reason:"RESEARCH_QUERY_FAILED",rows:[],totals:null};
   renderWalletRanking();
  }
  console.error("Pulse wallet research ranking",error);
 }finally{walletRankingBusy=false;}
}
function renderWalletRanking(){
 const r=state.walletRanking,home=el("opRankingRows"),detail=el("walletRankingRows");
 if(!home||!detail)return;
 if(r?.status!=="RESEARCH_ONLY"){
  const message=r?.status==="DATA_UNAVAILABLE"?
   "Dados incompletos ou consulta indisponível. Ranking suspenso para evitar conclusões falsas.":
   "Consultando dados reais de pesquisa…";
  home.innerHTML="<p class='ref-subdued'>"+esc(message)+"</p>";
  detail.innerHTML="<tr><td colspan='6' class='empty'>"+esc(message)+"</td></tr>";
  el("opRankingHighlights").textContent=message;
  el("walletRankingSummary").textContent=message;
  el("walletRankingNotice").textContent="Nenhuma classificação de lucro ou execução é permitida sem evidência verificável.";
  return;
 }
 const summary=r.totals.wallets+" carteiras observadas · "+r.totals.recurrent+
  " recorrentes · "+r.totals.withPriceEvidence+
  " com preço pós-sinal · 0 com edge líquido comprovado";
 el("opRankingHighlights").textContent=summary;
 el("walletRankingSummary").textContent=summary;
 el("walletRankingNotice").textContent=r.sourceDisclosure;
 const names={RECORRENTE_COM_MARCAS:"Recorrente · marca observada",
  RECORRENTE:"Recorrente · falta tape",
  PRECO_OBSERVADO:"Preço observado · pouca recorrência",
  AMOSTRA_INICIAL:"Amostra inicial"};
 function label(w){return esc(names[w.stage]||"Pesquisa inconclusiva");}
 function ident(w){return w.alias?esc(w.alias)+" · "+esc(short(w.address,4)):esc(short(w.address,6));}
 home.innerHTML=r.rows.slice(0,4).map(function(w,i){
  return "<div class='ref-ranking-item'><span class='ref-ranking-pos'>"+(i+1)+
   "</span><div class='ref-ranking-info'><strong title='"+esc(w.address)+"'>"+
   ident(w)+"</strong><small>"+label(w)+" · "+w.scanCount+
   " scans / "+w.distinctMints+" tokens · "+w.signalCount+
   " sinais prospectivos</small></div><span class='ref-ranking-gate'>NÃO PROVADO</span></div>";
 }).join("")||"<p class='ref-subdued'>Nenhuma carteira candidata encontrada na amostra.</p>";
 detail.innerHTML=r.rows.slice(0,25).map(function(w,i){
  const marks=w.marks5+"/"+w.marks15+"/"+w.marks30;
  const c=w.copyability;
  const coverage=c?.sampledSignals?["ms5","ms15","ms30"].map(function(t){
   return c.targets[t].observed+"/"+c.sampledSignals;
  }).join(" · "):"—";
  const markout=c?.sampledSignals?["ms5","ms15","ms30"].map(function(t){
   const v=c.targets[t].medianObservedMarkoutPct;
   return v==null?"—":(v>=0?"+":"")+v.toFixed(2)+"%";
  }).join(" · "):"—";
  const ack=c?.unverifiedAckSignalCount?
   " · "+c.unverifiedAckSignalCount+" sinais sem ACK explícito":"";
  const excluded=c?.excludedSignals?
   " · "+c.excludedSignals+" sinais excluídos (janela/baseline sem prova completa)":"";
  const lag=c?.sampledSignals?["ms5","ms15","ms30"].map(function(t){
   const v=c.targets[t].medianMarkOvershootMs;
   return v==null?"—":Math.round(v)+"ms";
  }).join(" · "):"—";
  const stress30=c?.sampledSignals?
   "30s, desconto ilustrativo de 2/5 p.p.: "+
   c.targets.ms30.illustrativeFriction.haircut2pp.positiveObserved+"/"+
   c.sampledSignals+" · "+
   c.targets.ms30.illustrativeFriction.haircut5pp.positiveObserved+"/"+
   c.sampledSignals+" marcas acima do desconto (não é ganho líquido)":
   "Estresse de 30s: sem sinais elegíveis";
  const shadow=w.shadowCount?String(w.shadowCount)+" simulações"+
   (w.costIncomplete?" · custo parcial":" · custos declarados"):"Sem simulação";
  return "<tr><td><strong>"+(i+1)+"</strong> · triagem</td>"+
   "<td title='"+esc(w.address)+"'><strong>"+ident(w)+"</strong><small class='ref-rank-sub'>"+
   esc(short(w.address,8))+"</small></td>"+
   "<td>"+w.scanCount+" scans · "+w.distinctMints+" tokens</td>"+
   "<td>"+w.signalCount+" sinais · 5/15/30s: "+marks+
   "<small class='ref-rank-sub'>Marcas ↑ "+w.positiveMarks+" / ↓ "+w.negativeMarks+"</small>"+
   "<small class='ref-rank-sub'>Cobertura 5/15/30s: "+esc(coverage)+" · "+(c?.sampledUtcDays||0)+" dia(s) UTC</small>"+
   "<small class='ref-rank-sub'>Variação mediana observada 5/15/30s: "+esc(markout)+" (não é P/L)</small>"+
   "<small class='ref-rank-sub'>Desvio mediano das marcas 5/15/30s: "+esc(lag)+" (não é latência de execução)</small>"+
   "<small class='ref-rank-sub'>"+esc(stress30)+"</small>"+
   "<small class='ref-rank-sub'>"+esc((c?.missingTargets||0)+" alvos censurados"+excluded+ack+" · custos e latência de transação desconhecidos · preços não executáveis")+"</small></td>"+
   "<td>"+esc(shadow)+"</td>"+
   "<td><span class='ref-ranking-unproven'>NÃO PROVADO</span><small class='ref-rank-sub'>"+
   label(w)+" · sem execução validada</small></td></tr>";
 }).join("")||"<tr><td colspan='6' class='empty'>Sem registros suficientes para triagem.</td></tr>";
}
function renderOperationalHome(){
 if(!el("opHomePlayers"))return;
 const x=operationalHomeModel({
  wallets:state.wallets,signals:state.signals,events:state.events,
  shadowTrades:state.shadowTrades,pilot:state.opPilot,
  pilotError:state.opPilotError,prospectiveTape:state.prospectiveTape
 });
 const ready=Boolean(state.opDataReady);
 el("opWalletCount").textContent=ready?String(x.activeWalletCount):"—";
 el("opMobileEvents").textContent=ready?String(state.events.length):"—";
 el("opSampleEvents").textContent=ready?String(state.events.length):"—";
 el("opFeedWhen").textContent=x.lastFeedAt?
  "Último evento: "+fmtTime(x.lastFeedAt)+" · até 100 trades exibidos":
  (ready?"Sem eventos na amostra recente":"Aguardando feed…");
 const rows=x.wallets.map(function(w){
  const name=w.alias||short(w.address,6);
  return "<div class='ref-wallet-row'><span class='ref-wallet-avatar' aria-hidden='true'>"+
   esc(String(name).charAt(0).toUpperCase())+"</span><div class='ref-wallet-details'>"+
   "<b title='"+esc(w.address)+"'>"+esc(name)+"</b>"+
   "<small>"+esc(short(w.address,5))+" · observação</small></div>"+
   "<span class='ref-wallet-type'>"+esc(w.category)+" / SHADOW</span></div>";
 }).join("");
 el("opHomePlayers").innerHTML=rows||(ready?
  "<p class='ref-subdued'>Nenhuma carteira monitorada confirmada.</p>":
  "<p class='ref-subdued'>Carregando carteiras…</p>");
 const source=ready?state.events.slice(0,5):[];
 const activityRows=source.map(function(e){
  const side=e.side==="BUY"?"BUY":e.side==="SELL"?"SELL":"TRADE";
  const iconSide=side==="SELL"?"sell":"buy";
  return "<div class='ref-event-row'>"+
   "<span class='ref-event-sign "+iconSide+"' aria-hidden='true'>"+(side==="BUY"?"↗":side==="SELL"?"↘":"·")+"</span>"+
   "<div style='min-width:0'><b title='"+esc(e.wallet)+"'>"+esc(short(e.wallet,7))+"</b>"+
   "<small title='"+esc(e.mint)+"'>"+esc(side)+" · "+esc(short(e.mint,4))+"</small></div>"+
   "<span>"+esc(fmtTime(e.received_ts))+"</span></div>";
 }).join("");
 el("opHomeActivity").innerHTML=activityRows||(ready?
  "<p class='ref-subdued'>Sem eventos na amostra autenticada.</p>":
  "<p class='ref-subdued'>Aguardando feed…</p>");
 el("opPilotProgress").textContent=x.pilot?x.pilot.attempted+" / "+x.pilot.max:"—";
 const pilotDesc=x.pilot?
  (x.pilot.enabled?"Piloto de pesquisa ativo":"Piloto concluído ou pausado")+
  " · "+x.pilot.verified+" janela(s) verificadas":
  (x.pilotError?"Falha ao consultar o piloto":"Sem piloto confirmado");
 el("opPilotState").textContent=pilotDesc;
 el("opSettingsPilot").textContent=pilotDesc;
 const discovery=state.opDiscovery;
 el("opDiscoveryProgress").textContent=discovery?
  String(discovery.attempts_started)+" / "+String(discovery.max_attempts):"—";
 const discoveryDetail=discovery?
  ((discovery.enabled&&new Date(discovery.expires_at).getTime()>Date.now())?
   "Ativo · 6 em 6 horas":"Encerrado ou pausado")+
   " · "+Number(discovery.windows_verified||0)+" coletas verificadas"+
   " · últimas candidatas: "+Number(discovery.last_candidates||0):
  (state.opDiscoveryError?"Dados indisponíveis":"Sem coleta automática confirmada");
 el("opDiscoveryState").textContent=discoveryDetail;
 el("opDiscoveryLabState").textContent=discovery?
  discoveryDetail+" · última tentativa: "+(discovery.last_attempt_at?fmtTime(discovery.last_attempt_at):"ainda não executada")+
  " · trades vistos na última: "+Number(discovery.last_trades_seen||0):
  discoveryDetail;
 el("opTapeMarks").textContent=x.tape?String(x.tape.marks):"—";
 el("opTapeMeta").textContent=x.tape?
  x.tape.signals+" sinais observados · "+x.tape.marks+
  " cotações de outros traders · não são preços executáveis":
  "Sem marcações prospectivas confirmadas";
 el("opSettingsEmail").textContent=state.session?.user?.email||"Sessão autenticada";
 // This area plot is a histogram of timestamped RECEIVED events. It is not
 // a simulation of account equity, wallet balance, token price or net P/L.
 const series=ready?pulseObservedActivity(state.events):null;
 const chartEmpty=el("opChartEmpty"),eventBubble=el("opEventBubble");
 if(series){
  el("opActivityLine").setAttribute("d",series.path);
  el("opActivityGlow").setAttribute("d",series.path);
  el("opActivityArea").setAttribute("d",series.area);
  const last=series.points[series.points.length-1];
  el("opActivityDot").setAttribute("cx",String(last.x));
  el("opActivityDot").setAttribute("cy",String(last.y));
  el("opActivityDot").setAttribute("visibility","visible");
  chartEmpty.hidden=true;eventBubble.hidden=false;
  el("opBubbleCount").textContent=String(last.count);
  el("opChartRange").textContent=fmtTime(series.firstAt)+" → "+fmtTime(series.lastAt)+" (hora local)";
  el("opChartSummary").textContent=series.totalEvents+" EVENTOS · AMOSTRA";
 }else{
  for(const id of ["opActivityLine","opActivityGlow","opActivityArea"])
   el(id).setAttribute("d","");
  el("opActivityDot").setAttribute("visibility","hidden");
  chartEmpty.hidden=false;eventBubble.hidden=true;
  el("opChartRange").textContent=ready?
   "Amostra temporal insuficiente para desenhar o gráfico":
   "Consultando timestamps do feed…";
  el("opChartSummary").textContent="PESQUISA · SEM DADOS SUFICIENTES";
 }
}
function ensurePolling(){ if(!state.timer)state.timer=setInterval(refresh,3000); }
async function boot(){
  bind();
  navigatePulse(pulseViewFromHash(window.location.hash),false);
  window.addEventListener("popstate",function(){navigatePulse(pulseViewFromHash(window.location.hash),false);});
  // Register before getSession: otherwise a fresh login from the auth gate
  // has no listener, and the 3-second refresh never starts.
  sb.auth.onAuthStateChange(function(_event,session){
    setTimeout(function(){
      var priorUser=state.session?.user?.id||null;
      var nextUser=session?.user?.id||null;
      if(priorUser!==nextUser){
        state.historicalSellEvidence=null;
        state.historicalSellLoadedUser=null;
        resetAtomicRoundtrip();state.atomicLoadedUser=null;
        state.atomicBuysUser=null;state.atomicWalletsUser=null;
      }
      state.session=session;
      if(session){
        showApp();ensurePolling();
        if(pulseViewFromHash(window.location.hash)==="shadow")
          void loadHistoricalSellEvidence();
        refresh().then(function(){
          // Logged-in state and registry must be loaded before wallet BUY picks.
          if(priorUser!==nextUser)loadObservedWalletBuys();
        });
        if(priorUser!==nextUser){
          state.researchWallets=[];
          const walletInput=el("jupiterV2TxTaker");
          if(walletInput)walletInput.value="";
          renderSavedResearchWallets();
          loadResearchWallets();
          state.opPilot=null;state.opPilotError=null;state.opDiscovery=null;state.opDiscoveryError=null;state.walletRanking={status:"NOT_LOADED"};walletRankingLastFetch=0;state.opDataReady=false;
          state.wallets=[];state.events=[];state.signals=[];state.shadowTrades=[];
          state.prospectiveTape=null;pilotLastFetchMs=0;
          renderOperationalHome();
          state.campaign.stopRequested=true;
          state.campaign.progress=null;
          state.campaign.replayMode=false;
          state.campaign.error=null;
          state.campaign.status="Consultando histórico SHADOW e meta de coleta…";
          renderShadowCampaign();
          loadShadowReport();
          // Re-query the authenticated, read-only pool tape on a fresh login.
          state.pumpSwapQuoteLab=null;
          state.independentRoute=null;
          state.independentRouteReadiness=null;
          state.observedWalletBuys=[];state.buyOnlyQuote=null;state.observedExitQuote=null;state.venueResult=null;state.jupiterV2Quote=null;
          renderBuyOnlyQuote();renderObservedExitQuote();renderObservedWalletBuys();
          renderIndependentRouteReadiness();
          loadIndependentRouteReadiness();
          renderIndependentRoute();
          renderPumpSwapQuoteLab();
          loadPumpSwapQuoteLab();
        }
      }else{
        state.shadowReport=null;state.shadowReportError=null;
        state.opPilot=null;state.opPilotError=null;state.opDiscovery=null;state.opDiscoveryError=null;state.walletRanking={status:"NOT_LOADED"};walletRankingLastFetch=0;state.opDataReady=false;
        state.wallets=[];state.events=[];state.signals=[];state.shadowTrades=[];
        state.prospectiveTape=null;pilotLastFetchMs=0;
        renderOperationalHome();
        state.campaign.progress=null;state.campaign.replayMode=false;
        state.campaign.error=null;state.campaign.status="Entre na sua conta para consultar a amostra.";
        renderShadowCampaign();
        showAuth();
      }
    },0);
  });
  var r=await sb.auth.getSession();
  if(r.error||!r.data||!r.data.session){showAuth();return;}
  state.session=r.data.session;showApp();ensurePolling();
  await refresh();await loadShadowReport();await loadPumpSwapQuoteLab();
  await loadIndependentRouteReadiness();
  await loadResearchWallets();
  await loadObservedWalletBuys();
}
function bind(){
  el("loginForm").addEventListener("submit",async function(e){
    e.preventDefault(); el("loginMsg").textContent="Entrando…";
    var r=await sb.auth.signInWithPassword({email:el("email").value.trim(),password:el("password").value});
    el("loginMsg").textContent=r.error?"E-mail ou senha inválidos.":"";
  });
  el("logoutBtn").onclick=function(){sb.auth.signOut();};
  el("refreshBtn").onclick=function(){refresh(true);};
  el("opRefreshBtn").onclick=function(){pulseToast("Consultando dados do Pulse…");refresh(true);};
  el("benchmarkFeedsBtn").onclick=benchmarkFeeds;
  el("opBenchmarkMobileBtn").onclick=benchmarkFeeds;
  el("scanWalletsBtn").onclick=scanWallets;
  el("walletFollowthroughBtn").onclick=function(){loadShadowReport({includeWalletResearch:true});};
  el("prospectiveTapeBtn").onclick=observeProspectiveTape;
  el("targetObserveBtn").onclick=observeTopCandidates;
  el("targetSeriesBtn").onclick=startTargetedSeries;
  el("targetSeriesStopBtn").onclick=function(){state.targetedSeries.stopRequested=true;
    state.targetedSeries.status="Parada solicitada: nenhuma nova janela será iniciada.";
    renderTargetedSeries();};
  el("sampleOpenScanner").onclick=function(){navigatePulse("scanner");};
  el("exitWindowBtn").onclick=runExitWindow;
  el("shadowLatencyBtn").onclick=loadShadowReport;
  el("pumpSwapQuoteBtn").onclick=loadPumpSwapQuoteLab;
  el("independentRouteBtn").onclick=loadIndependentRoute;
  el("observedWalletBuysBtn").onclick=loadObservedWalletBuys;
  el("buyOnlyQuoteBtn").onclick=loadBuyOnlyQuote;
  el("observedExitQuoteBtn").onclick=loadObservedExitQuote;
  el("observedVenueBtn").onclick=loadObservedVenue;
  el("jupiterV2RouteBtn").onclick=loadJupiterV2Quote;
  el("jupiterV2TxPreviewBtn").onclick=loadJupiterV2TxPreview;
  el("atomicRoundtripBtn").onclick=function(){loadAtomicRoundtripResearch();};
  renderAtomicRoundtrip();
  el("historicalSellRefreshBtn").onclick=function(){loadHistoricalSellEvidence({force:true});};
  renderHistoricalSellEvidence();
  el("jupiterV2ResearchWalletSelect").onchange=function(){
    const address=this.value;
    if(address&&state.researchWallets.some(w=>w.address===address)){
      el("jupiterV2TxTaker").value=address;
      state.jupiterV2TxPreview=null;
      renderJupiterV2TxPreview();
    }
  };
  el("jupiterV2TxTaker").addEventListener("input",function(){
    const addr=this.value.trim();
    const list=el("jupiterV2ResearchWalletSelect");
    if(list)list.value=state.researchWallets.some(w=>w.address===addr)?addr:"";
    state.jupiterV2TxPreview=null;renderJupiterV2TxPreview();
  });
  for(const id of ["observedWalletBuySelect","observedWalletBuyStake"]){
    el(id).addEventListener("change",function(){
      state.venueResult=null;state.jupiterV2Quote=null;state.jupiterV2TxPreview=null;renderVenue();renderJupiterV2Quote();
      if(id==="observedWalletBuySelect")resetAtomicRoundtrip();
    });
  }
  el("observedWalletBuySelect").onchange=function(){
    resetAtomicRoundtrip();
    state.buyOnlyQuote=null;state.observedExitQuote=null;state.venueResult=null;state.jupiterV2Quote=null;state.jupiterV2TxPreview=null;
    renderBuyOnlyQuote();renderObservedExitQuote();renderJupiterV2Quote();
  };
  el("observedWalletBuyStake").onchange=function(){
    state.buyOnlyQuote=null;state.observedExitQuote=null;state.venueResult=null;state.jupiterV2Quote=null;state.jupiterV2TxPreview=null;
    renderBuyOnlyQuote();renderObservedExitQuote();renderJupiterV2Quote();
  };
  el("independentRouteStatusBtn").onclick=function(){loadIndependentRouteReadiness({probe:true});};
  el("campaignStartBtn").onclick=startShadowCampaign;
  el("campaignViewEvidenceBtn").onclick=function(){
    var target=el("phaseTwoEvidenceCard");
    if(target)target.scrollIntoView({behavior:"smooth",block:"start"});
    if(state.session && !state.shadowReport && !state.shadowReportLoading)loadShadowReport();
  };
  el("campaignStopBtn").onclick=function(){state.campaign.stopRequested=true;state.campaign.status="Parada solicitada: a janela em execução será concluída, sem iniciar outra.";renderShadowCampaign();};
  renderShadowCampaign();
  document.querySelectorAll(".nav,.op-navigate").forEach(function(btn){
    btn.addEventListener("click",function(){navigatePulse(btn.dataset.target);});
  });
  document.querySelectorAll(".op-security-open").forEach(function(btn){
    btn.addEventListener("click",function(){
      var dialog=el("opSecurityDialog");
      if(dialog&&typeof dialog.showModal==="function")dialog.showModal();
      else pulseToast("LIVE BLOQUEADO: pesquisa SHADOW apenas. Nenhuma ordem real é enviada.");
    });
  });
  el("opLogoutBtn").onclick=function(){sb.auth.signOut();};
}
async function refresh(){
  if(!state.session||state.loading)return; state.loading=true;
  try{
    var since=todayIso();
    var results=await Promise.all([
      sb.from("pulse_wallets").select("address,alias,category,enabled,max_copy_latency_ms").order("category"),
      sb.from("pulse_events").select("provider,signature,wallet,mint,side,pool,source_event_ts,received_ts,source_to_received_ms").order("received_ts",{ascending:false}).limit(100),
      sb.from("pulse_signals").select("signature,wallet,mint,decision,skip_reason,wallet_category,received_to_decision_ms,engine_only_ms,decision_ts").order("decision_ts",{ascending:false}).limit(250),
      sb.from("pulse_signals").select("*",{count:"exact",head:true}).gte("decision_ts",since),
      sb.from("pulse_signals").select("*",{count:"exact",head:true}).gte("decision_ts",since).eq("decision","PASS"),
      sb.from("pulse_signals").select("*",{count:"exact",head:true}).gte("decision_ts",since).eq("decision","SKIP"),
      sb.from("pulse_feed_benchmarks").select("probe_wallet,duration_ms,pumpdev_connected,pumpportal_connected,pumpdev_events,pumpportal_events,matched_signatures,pumpdev_first,pumpportal_first,ties,avg_pumpdev_minus_pumpportal_ms,winner,provider_status,created_at").order("created_at",{ascending:false}).limit(1),
      sb.from("pulse_scans").select("id,source,duration_ms,tokens_watched,trades_seen,candidate_count,status,metadata,created_at").order("created_at",{ascending:false}).limit(1),
      sb.from("pulse_shadow_trades").select("signal_signature,wallet,mint,status,quote_provider,quote_method,shadow_stake_sol,entry_ts,entry_tokens,entry_spot_price_sol,entry_simulated_price_sol,entry_protocol_fee_sol,entry_price_impact_pct,cost_model_status,exit_reason,exit_ts,gross_pnl_sol,net_pnl_sol,hold_ms,max_favorable_excursion_pct,max_adverse_excursion_pct,last_mark_net_pnl_pct,created_at").order("created_at",{ascending:false}).limit(100),
      sb.from("pulse_feed_benchmarks").select("created_at,pumpdev_events,pumpportal_events,provider_status").contains("provider_status",{probe_mode:"CANDIDATE_OBSERVE_ONLY"}).order("created_at",{ascending:false}).limit(TARGETED_HISTORY_LIMIT),
      sb.from("pulse_feed_benchmarks").select("created_at,provider_status").contains("provider_status",{probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE"}).order("created_at",{ascending:false}).limit(1)
    ]);
    if(results[0].error)throw results[0].error; if(results[1].error)throw results[1].error; if(results[2].error)throw results[2].error; if(results[6].error)throw results[6].error; if(results[7].error)throw results[7].error; if(results[8].error)throw results[8].error; if(results[9].error)throw results[9].error; if(results[10].error)throw results[10].error;
    state.wallets=results[0].data||[]; state.events=results[1].data||[]; state.signals=results[2].data||[]; state.benchmark=(results[6].data&&results[6].data[0])||null; state.scan=(results[7].data&&results[7].data[0])||null; state.shadowTrades=results[8].data||[];
    state.targetedHistory=results[9].data||[];
    var lastTape=(results[10].data||[])[0];
    state.prospectiveTape=lastTape?.provider_status?.prospective_tape||
      state.prospectiveTape;
    var lastTarget=state.targetedHistory[0]||null;
    state.targetedObservation=lastTarget?{...(lastTarget.provider_status?.targeted_observation||{}),
      checked_at:lastTarget.created_at,provider_status:lastTarget.provider_status}:null;
    state.candidates=[];
    if(state.scan&&state.scan.id){
      var cr=await sb.from("pulse_wallet_candidates").select("address,buy_count,sell_count,buy_sol_total,max_buy_sol,unique_mints,activity_score,category_suggestion,created_at").eq("scan_id",state.scan.id).order("activity_score",{ascending:false}).limit(20);
      if(cr.error)throw cr.error; state.candidates=cr.data||[];
    }
    var rr=await sb.from("pulse_wallet_candidate_rollup").select("address,scan_count,distinct_mints,buy_count_total,buy_sol_total,max_buy_sol,qualification").limit(200);
    if(rr.error)throw rr.error;
    state.candidateRollup=new Map((rr.data||[]).map(function(x){return [x.address,x];}));
    // Bounded, read-only scanner history. Fail closed when candidate rows are
    // incomplete rather than mistaking a cap/HTTP error for zero recurrence.
    try{
      const previous=await sb.from("pulse_scans")
        .select("id,created_at,status,mode,candidate_count")
        .eq("status","complete").eq("mode","shadow")
        .order("created_at",{ascending:false}).limit(RADAR_SCAN_LIMIT);
      if(previous.error)throw previous.error;
      const scans=previous.data||[];
      let samples=[];
      if(scans.length){
        const candidates=await sb.from("pulse_wallet_candidates")
          .select("scan_id,address,buy_count,buy_sol_total,unique_mints,raw_summary")
          .in("scan_id",scans.map(x=>x.id)).limit(RADAR_CANDIDATE_ROWS_LIMIT);
        if(candidates.error)throw candidates.error;
        samples=candidates.data||[];
      }
      state.recurrenceRadar=buildRecurrenceRadar(scans,samples,state.wallets,Date.now());
    }catch(error){
      console.error("Pulse recurrence radar",error);
      state.recurrenceRadar={status:"DATA_UNAVAILABLE",reason:"RADAR_DATA_QUERY_FAILED",
        ranked:[],scans_checked:null,independently_repeated:null,recurring_multi_mint:null};
    }
    state.opDataReady=true;
    render({total:results[3].count||0,pass:results[4].count||0,skip:results[5].count||0});
    void loadPilotStatus();
    void loadWalletRanking();
  }catch(e){console.error("pulse dashboard",e);}
  finally{state.loading=false;}
}
function render(counts){
  var active=state.wallets.filter(function(w){return w.enabled&&w.category!=="BLOCKED";});
  var cats={A:0,B:0,C:0}; state.wallets.forEach(function(w){if(w.enabled&&cats[w.category]!==undefined)cats[w.category]++;});
  el("walletCount").textContent=active.length; el("walletBreakdown").textContent="A "+cats.A+" · B "+cats.B+" · C "+cats.C;
  el("signalsToday").textContent=counts.total; el("passToday").textContent=counts.pass+" PASS"; el("skipToday").textContent=counts.skip+" SKIP";
  var lat=state.signals.map(function(s){return s.received_to_decision_ms;});
  var eng=state.signals.map(function(s){return s.engine_only_ms;});
  var p50=pct(lat,.5),p95=pct(lat,.95),nums=lat.map(Number).filter(Number.isFinite),max=nums.length?Math.max.apply(null,nums):null;
  el("latencyP50").textContent=fmtMs(p50); el("latencyP95Mini").textContent="p95 "+fmtMs(p95); el("latP50Big").textContent=fmtMs(p50); el("latP95Big").textContent=fmtMs(p95); el("engineP50").textContent=fmtMs(pct(eng,.5)); el("latMax").textContent=fmtMs(max);
  renderStatus(); renderBenchmark(); renderScanner(); renderRecurrenceRadar(); renderWalletFollowthrough(); renderProspectiveTape(); renderTargetedObservation(); renderTargetedHistory(); renderTargetedSeries(); renderShadow(); renderShadowLatency(); renderFeed(); renderAudit(); renderWallets(); renderOperationalHome(); renderWalletRanking();
}
function renderStatus(){
  var latest=state.events[0], latestDecision=state.signals[0], pill=el("streamPill");
  if(!latest){el("feedStatus").textContent="SEM DADOS";el("feedMeta").textContent="listener ainda não gravou eventos";pill.className="pill idle";pill.innerHTML="<i></i>SEM EVENTOS";el("lastEventAt").textContent="—";el("lastDecisionAt").textContent=latestDecision?fmtTime(latestDecision.decision_ts):"—";return;}
  var age=Date.now()-new Date(latest.received_ts).getTime(),recent=Number.isFinite(age)&&age<120000;
  el("feedStatus").textContent=recent?"RECENTE":"SEM EVENTO RECENTE"; el("feedMeta").textContent=recent?"evento recebido há "+Math.max(0,Math.round(age/1000))+"s":"último evento "+fmtTime(latest.received_ts);
  pill.className="pill "+(recent?"ok":"idle"); pill.innerHTML="<i></i>"+(recent?"FEED RECENTE":"FEED OCIOSO");
  el("lastEventAt").textContent=fmtTime(latest.received_ts); el("lastDecisionAt").textContent=latestDecision?fmtTime(latestDecision.decision_ts):"—";
}
function renderBenchmark(){
  var b=state.benchmark;
  if(!b){
    el("benchState").textContent="SEM TESTE";
    el("benchPumpDev").textContent="—"; el("benchPumpPortal").textContent="—"; el("benchMatched").textContent="—"; el("benchWinner").textContent="—";
    el("benchSummary").textContent="O benchmark compara os dois feeds na mesma wallet e registra qual recebeu a mesma transação primeiro.";
    return;
  }
  var pd=Number(b.pumpdev_events||0),pp=Number(b.pumpportal_events||0),total=pd+pp,matched=Number(b.matched_signatures||0);
  el("benchState").textContent=!(b.pumpdev_connected&&b.pumpportal_connected)?"INCOMPLETO":matched>0?"PAREADO":"SEM PAREAMENTO";
  el("benchPumpDev").textContent=(b.pumpdev_connected?"OK":"FALHA")+" · "+pd;
  el("benchPumpPortal").textContent=(b.pumpportal_connected?"OK":"FALHA")+" · "+pp;
  el("benchMatched").textContent=matched;
  var winner=(matched===0&&pd>0&&pp===0)?"PUMPDEV RECEBEU / PORTAL 0":(matched===0&&pp>0&&pd===0)?"PUMPPORTAL RECEBEU / DEV 0":({pumpdev:"PUMPDEV",pumpportal:"PUMPPORTAL",tie:"EMPATE",no_sample:"SEM PAREAMENTO",connection_error:"ERRO DE CONEXÃO"}[b.winner]||"—");
  el("benchWinner").textContent=winner;
  var when=fmtTime(b.created_at),secs=Math.round(Number(b.duration_ms||0)/1000);
  if(b.winner==="no_sample"){
    if(pd>0&&pp===0) el("benchSummary").textContent="Último teste "+when+" · "+secs+"s. PumpDev recebeu "+pd+" evento(s); PumpPortal conectou, mas recebeu 0. Ainda não há comparação pareada de latência.";
    else if(pp>0&&pd===0) el("benchSummary").textContent="Último teste "+when+" · "+secs+"s. PumpPortal recebeu "+pp+" evento(s); PumpDev recebeu 0. Ainda não há comparação pareada de latência.";
    else el("benchSummary").textContent="Último teste "+when+" · "+secs+"s. Os dois feeds conectaram, mas nenhuma wallet monitorada negociou nesse intervalo.";
  }else if(b.winner==="connection_error"){
    el("benchSummary").textContent="Último teste "+when+" · houve falha de conexão em pelo menos um feed.";
  }else{
    var delta=Number(b.avg_pumpdev_minus_pumpportal_ms),detail=Number.isFinite(delta)?" · diferença média "+fmtMs(Math.abs(delta)):"";
    el("benchSummary").textContent="Último teste "+when+" · "+total+" evento(s) · "+matched+" transação(ões) pareadas · vencedor "+winner+detail+".";
  }
  var coverage=b.provider_status?.probe_coverage;
  if(coverage && coverage.targeted_candidate_observation)
    el("benchSummary").textContent+=" · Observação dirigida de "+Number(coverage.selected_C||0)+
      " wallets C da última descoberta: SEM B, SEM ENTRADAS, sem validação de lucro.";
  else if(coverage) el("benchSummary").textContent+=" · Wallets B/C nesta janela: "+Number(coverage.selected_total||0)+" de "+Number(coverage.total_available||0)+
    " (B "+Number(coverage.selected_B||0)+", C "+Number(coverage.selected_C||0)+"). Seleção C exploratória ou por atividade histórica; não valida lucratividade.";
  if(coverage && coverage.activity_priority_mode && !coverage.targeted_candidate_observation){
    var label=({HISTORICAL_C_PRIORITY:"C priorizada por eventos históricos",FAIR_C_EXPLORATION:"C em rotação exploratória",FAIR_ROTATION_NO_RECENT_EVIDENCE:"C em rotação sem evidência histórica suficiente"})[coverage.activity_priority_mode]||"C em rotação";
    el("benchSummary").textContent+=" · "+label+". Histórico "+Number(coverage.activity_lookback_hours||0)+"h, "+Number(coverage.activity_event_rows||0)+" eventos consultados.";
    if(coverage.activity_lookup_status==="OK_BOUNDED_PER_WALLET")
      el("benchSummary").textContent+=" Amostragem por C: até "+
        Number(coverage.activity_max_rows_per_wallet||0)+" eventos/carteira, "+
        Number(coverage.activity_sampled_wallets||0)+" C consultadas, "+
        Number(coverage.activity_sample_capped_wallets||0)+" amostras no limite. Não é histórico completo.";
    else if(coverage.activity_lookup_status && coverage.activity_lookup_status!=="OK")
      el("benchSummary").textContent+=" Consulta histórica: "+
        String(coverage.activity_lookup_status).slice(0,45)+" (fallback exploratório).";
  }
  var ep=b.provider_status?.event_persistence;
  if(ep){
    el("benchSummary").textContent+=" · Persistência auditada: "+
      Number(ep.verified_event_count||0)+"/"+Number(ep.unique_event_count||0)+
      " eventos únicos, "+Number(ep.recovered_on_retry_count||0)+" recuperados em retry.";
  }
  var timing=b.provider_status?.latency_observability;
  if(timing){
    var p95=timing.receive_to_decision_p95_ms;
    el("benchSummary").textContent+=" · Medição local p95: "+(p95==null?"—":fmtMs(p95))+
      "; timestamp de origem: "+Number(timing.source_timestamps_present||0)+"/"+Number(timing.provider_events_seen||0)+
      ". Atraso blockchain→feed, execução e limite real de cópia NÃO verificados.";
    if(Number(timing.local_quote_ready_count||0)>0)
      el("benchSummary").textContent+=" Quote local pronta p95 "+fmtMs(timing.receive_to_quote_ready_p95_ms)+
        " (modelo SHADOW, não ordem).";
  }
  var q=b.provider_status?.shadow_quote_quality;
  if(q){
    el("benchSummary").textContent+=" · SHADOW: "+Number(q.pass_signals||0)+" PASS, "+
      Number(q.quoted_entries||0)+" entrada(s) cotada(s), "+
      Number(q.missing_quote||0)+" sem cotação.";
    if(q.max_anonymous_subscriptions){
      el("benchSummary").textContent+=" Orçamento PumpDev anônimo: até "+
        Number(q.max_wallet_streams||0)+" wallets + "+Number(q.max_token_streams||0)+
        " streams de preço (limite "+Number(q.max_anonymous_subscriptions)+").";
    }
    if(Number(q.verified_wsol_alias_entries||0)>0)
      el("benchSummary").textContent+=" "+
        Number(q.verified_wsol_alias_entries)+" cotação(ões) verificadas por reserva WSOL alternativa.";
    if(q.exit_engine_version){
      el("benchSummary").textContent+=" Saídas: "+String(q.exit_engine_version)+
        ", "+Number(q.valid_exit_marks||0)+" ticks válidos; ticks rejeitados são auditados.";
    }
    if(Number(q.missing_token_stream_count||0)>0)
      el("benchSummary").textContent+=" ATENÇÃO: "+Number(q.missing_token_stream_count)+
        " token(s) sem stream de preço; saída/latência SHADOW possivelmente incompletas.";
    if(Number(q.rejected_entry_no_valid_reserves||0)>0)
      el("benchSummary").textContent+=" "+Number(q.rejected_entry_no_valid_reserves)+
        " PASS sem reservas válidas para construir entrada.";
    var reasons=q.missing_quote_reasons;
    if(reasons){
      var names={UNSUPPORTED_QUOTE_MINT:"cotação em token diferente de SOL",
        UNSUPPORTED_QUOTE_DECIMALS:"decimais da cotação incompatíveis",
        UNSUPPORTED_POOL_MODEL:"pool swap exige modelo de preço próprio",
        UNSUPPORTED_TOKEN_DECIMALS:"decimais do token incompatíveis com modelo de curva",
        POST_COMPLETE_ROUTE_UNVERIFIED:"curva concluída; rota de saída não validada",
        SYNTHETIC_MIGRATION_UNVERIFIED:"compra V3/migração sintética exige cotação própria",
        INCONSISTENT_WSOL_RESERVES:"reservas SOL/WSOL divergentes",
        MISSING_VSOL:"reserva SOL ausente",MISSING_VTOKENS:"reserva tokens ausente",
        NONFINITE_VSOL:"reserva SOL inválida",NONFINITE_VTOKENS:"reserva tokens inválida",
        NONPOSITIVE_VSOL:"reserva SOL não positiva",NONPOSITIVE_VTOKENS:"reserva tokens não positiva",
        PUMPDEV_NOT_OBSERVED:"evento PumpDev não visto",CURVE_MODEL_REJECTED:"modelo recusou cotação"};
      var details=Object.keys(names).filter(function(k){return Number(reasons[k]||0)>0;})
        .map(function(k){return names[k]+": "+Number(reasons[k]);});
      if(details.length)el("benchSummary").textContent+=" Motivos do PASS sem cotação: "+details.join("; ")+
        ". Nenhuma compra sintética foi criada.";
    }
  }
}

function renderScanner(){
  var scan=state.scan;
  if(!scan){
    el("scanState").textContent="AINDA NÃO RODOU";
    el("scanTokens").textContent="0";
    el("scanCoverage").textContent="até 4 tokens simultâneos + lançamentos · cobertura parcial";
    el("scanTrades").textContent="0";
    el("scanCandidates").textContent="0";
    el("scanWhen").textContent="—";
    el("candidateRows").innerHTML="<tr><td colspan='7' class='empty'>Rode o scanner para descobrir wallets candidatas automaticamente.</td></tr>";
    return;
  }
  el("scanState").textContent=scan.status==="complete"?"CONCLUÍDO":String(scan.status||"—").toUpperCase();
  el("scanTokens").textContent=Number(scan.tokens_watched||0);
  var scope=scan.metadata?.discovery_coverage;
  el("scanCoverage").textContent=scope ?
    Number(scope.unique_tokens_subscribed||0)+" de "+Number(scope.unique_launches_seen||0)+
    " lançamentos · "+Number(scope.rotations||0)+" troca(s) · até 4 tokens simultâneos" :
    "até 4 tokens simultâneos + lançamentos · amostra parcial";
  el("scanTrades").textContent=Number(scan.trades_seen||0);
  el("scanCandidates").textContent=Number(scan.candidate_count||0);
  el("scanWhen").textContent=fmtTime(scan.created_at);
  var html=state.candidates.map(function(c,i){
    var strong=String(c.category_suggestion||"C")==="B";
    var r=state.candidateRollup.get(c.address)||{};
    var q=String(r.qualification||"ONE_SCAN_ONLY");
    var qLabel=q==="READY_FOR_REGISTRY_C"?"PRONTA P/ REGISTRY C":q==="REPEAT_CANDIDATE"?"REPETIU":"1 SCAN SÓ";
    // Mirror the existing Registry C gate for DISPLAY ONLY. Never approve/promo wallets here.
    var known=function(v){return v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))&&Number(v)>=0;};
    var scans=known(r.scan_count)?Number(r.scan_count):null;
    var mints=known(r.distinct_mints)?Number(r.distinct_mints):null;
    var buySol=known(r.buy_sol_total)?Number(r.buy_sol_total):null;
    var missing=[];
    if(scans===null)missing.push("scans sem dados");else if(scans<3)missing.push((3-scans)+" scan(s)");
    if(mints===null)missing.push("tokens distintos sem dados");else if(mints<2)missing.push((2-mints)+" token(s) distinto(s)");
    if(buySol===null)missing.push("volume em SOL sem dados");
    else if(buySol<3)missing.push((3-buySol).toFixed(6).replace(/0+$/,"").replace(/\.$/,"")+" SOL em compras observadas");
    var qNote=q==="READY_FOR_REGISTRY_C"?
      "Cumpriu o gate acumulado para entrada apenas na categoria C (observação). NÃO significa lucratividade ou aprovação B.":
      "Gate de entrada automática apenas na categoria C: 3 scans, 2 tokens distintos e 3 SOL observados. "+
      (missing.length?"Ainda falta: "+missing.join("; ")+". ":"Dados suficientes para rever o estado do gate no banco. ")+
      "Não autoriza categoria B nem operações reais.";
    var progressScans=scans===null?"—":String(scans);
    var progressSol=buySol===null?"—":buySol.toFixed(3);
    return "<tr><td><b>#"+(i+1)+"</b></td><td class='mono' title='"+esc(c.address)+"'>"+esc(short(c.address,7))+"</td><td>"+Number(c.buy_sol_total||0).toFixed(3)+" SOL</td><td>"+Number(c.max_buy_sol||0).toFixed(3)+" SOL</td><td>"+Number(c.buy_count||0)+"</td><td>"+Number(c.unique_mints||0)+"</td><td><span class='"+(strong?"decision-pass":"muted")+" tip' data-tip='Força somente desta amostra. Não é categoria A/B/C do registry.'>"+(strong?"FORTE":"OBSERVAR")+" · "+Number(c.activity_score||0).toFixed(1)+"</span></td><td><span class='tip qualification' data-tip='"+esc(qNote)+"'>"+esc(qLabel)+" · "+esc(progressScans)+"/3 scans · "+esc(progressSol)+"/3 SOL</span></td></tr>";
  }).join("");
  el("candidateRows").innerHTML=html||"<tr><td colspan='8' class='empty'>O scan terminou, mas nenhuma wallet passou do filtro mínimo de 0,10 SOL nesta amostra.</td></tr>";
}

function fmtRadarStamp(value){
 var date=new Date(value);
 return Number.isNaN(date.getTime())?"—":
  date.toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
}
function renderRecurrenceRadar(){
 var x=state.recurrenceRadar||{},s=el("radarScans"),r=el("radarRepeated"),
  m=el("radarMultiMint"),note=el("radarNote"),body=el("radarRows");
 if(!s||!r||!m||!note||!body)return;
 var usable=x.status==="VERIFIED_BOUNDED_RADAR";
 s.textContent=usable||x.status==="NO_COMPLETED_SCANS"?String(x.scans_checked||0):"—";
 r.textContent=usable||x.status==="NO_COMPLETED_SCANS"?String(x.independently_repeated||0):"—";
 m.textContent=usable||x.status==="NO_COMPLETED_SCANS"?String(x.recurring_multi_mint||0):"—";
 if(!usable){
  note.textContent=x.status==="NO_COMPLETED_SCANS"?
    "Nenhum scanner SHADOW concluído. Clique em SCANNER 1 · DESCOBRIR WALLETS · 30S para gerar observações.":
    "Radar inconclusivo: fonte de dados incompleta ou indisponível ("+
    String(x.reason||x.status||"sem relatório").slice(0,80)+"). Não é correto afirmar zero recorrência.";
  body.innerHTML="<tr><td colspan='7' class='empty'>Evidência histórica insuficiente para ranking.</td></tr>";
  return;
 }
 note.textContent="Janela de análise: "+Number(x.scans_checked)+" scans SHADOW concluídos, "+
  Number(x.wallets_found)+" wallets identificadas; "+
  Number(x.independently_repeated)+" com observações espaçadas por pelo menos 5 minutos. "+
  "Não equivale a lucro, recomendação ou elegibilidade para cópia.";
 var names={RECURRING_MULTI_TOKEN:"REAPARECEU · MÚLTIPLOS TOKENS",
  RECURRING_SAME_TOKEN:"REAPARECEU · 1 TOKEN",
  REPEAT_TOO_CLOSE:"REPETIU · INTERVALO CURTO",
  ONE_SCAN_ONLY:"1 SCAN SÓ"};
 body.innerHTML=(x.ranked||[]).map(function(w){
  return "<tr><td class='mono' title='"+esc(w.address)+"'>"+
   esc(short(w.address,6))+
   (w.already_registered?" <span class='muted'>("+esc(w.registry_category||"registro")+")</span>":"")+
   "</td><td>"+Number(w.scans_seen)+" / "+Number(w.independent_scans)+
   "</td><td>"+Number(w.days_utc)+
   "</td><td>"+Number(w.distinct_mints)+
   "</td><td>"+Number(w.buys)+" / "+Number(w.sol).toFixed(3)+" SOL"+
   "</td><td>"+fmtRadarStamp(w.first_scan_at)+" → "+fmtRadarStamp(w.last_scan_at)+
   "</td><td>"+esc(names[w.status]||"AMOSTRA INCOMPLETA")+"</td></tr>";
 }).join("")||"<tr><td colspan='7' class='empty'>Nenhuma carteira observada nos scans consultados.</td></tr>";
}

function renderWalletFollowthrough(){
 var btn=el("walletFollowthroughBtn"),num=el("followthroughWalletCount"),
  pairs=el("followthroughPairCount"),edge=el("followthroughEdgeState"),
  note=el("followthroughNote"),table=el("followthroughRows");
 if(!btn||!num||!pairs||!edge||!note||!table)return;
 btn.disabled=Boolean(state.shadowReportLoading||state.campaign.running||state.probeBusy);
 btn.textContent=state.shadowReportLoading?"AUDITANDO PREÇOS…":"AUDITAR PREÇOS PÓS-BUY";
 edge.textContent="NÃO";
 const info=state.walletFollowthrough;
 if(state.walletFollowthroughError){
  note.textContent="Falha na consulta autenticada: "+String(state.walletFollowthroughError).slice(0,140)+
    ". Nenhuma conclusão econômica foi gerada.";
  num.textContent="—";pairs.textContent="—";
  table.innerHTML="<tr><td colspan='7' class='empty'>Pesquisa indisponível.</td></tr>";
  return;
 }
 if(!info){
  num.textContent="—";pairs.textContent="—";
  note.textContent="Clique em AUDITAR PREÇOS PÓS-BUY para examinar as carteiras recorrentes. "+
    "Variações de reservas da própria wallet não são lucros nem evidência de execução.";
  table.innerHTML="<tr><td colspan='7' class='empty'>Pesquisa ainda não executada.</td></tr>";
  return;
 }
 var wallets=Array.isArray(info.wallets)?info.wallets:[];
 num.textContent=String(wallets.length);
 var complete=info.status==="RESEARCH_NOT_PROFIT_PROOF";
 pairs.textContent=complete?String(wallets.reduce(function(n,w){return n+Number(w.paired_quotes||0);},0)):"—";
 note.textContent=(complete?"Pesquisa observacional concluída. ":"Cobertura incompleta: "+String(info.status||"indisponível")+". ")+
   "Somente eventos posteriores da mesma wallet, 5–60s, em reservas WSOL; "+
   "amostra seletiva, sem trilha contínua ou custos completos. "+
   "Nenhuma vantagem econômica comprovada ou operação real.";
 var display={SAME_WALLET_QUOTE_MARKOUT_SAMPLE:"PREÇO OBSERVADO, NÃO P/L",
  NO_PERSISTED_WALLET_FEED:"SEM FEED PERSISTIDO",
  EVENT_ROW_CAP_REACHED:"AMOSTRA EXCEDEU LIMITE",
  INVALID_PERSISTED_FEED_ROW:"DADO INCONSISTENTE",
  EVENT_QUERY_UNAVAILABLE:"CONSULTA INDISPONÍVEL"};
 table.innerHTML=wallets.map(function(w){
  var paired=w.paired_quotes==null?"—":String(w.paired_quotes);
  var med=w.markout_p50_pct==null?"—":Number(w.markout_p50_pct).toFixed(2)+"%*";
  return "<tr><td class='mono' title='"+esc(w.address)+"'>"+esc(short(w.address,6))+
   "</td><td>"+Number(w.scans||0)+"</td><td>"+
   (w.sampled_events==null?"—":Number(w.sampled_events))+"</td><td>"+
   (w.valid_buy_quotes==null?"—":Number(w.valid_buy_quotes))+"</td><td>"+
   paired+"</td><td>"+med+"</td><td>"+esc(display[w.status]||w.status||"SEM PROVA")+"</td></tr>";
 }).join("")||"<tr><td colspan='7' class='empty'>Nenhuma carteira recorrente elegível à pesquisa.</td></tr>";
}
function renderProspectiveTape(){
 var btn=el("prospectiveTapeBtn"),signals=el("prospectiveSignals"),
  marks=el("prospectiveMarks"),profit=el("prospectiveProfit"),note=el("prospectiveNote"),
  tbody=el("prospectiveRows");
 if(!btn||!signals||!marks||!profit||!note||!tbody)return;
 btn.disabled=Boolean(state.probeBusy||state.campaign.running);
 btn.textContent=state.probeBusy==="prospective"?"SCANNER 2 · MONITORANDO PREÇOS…":"SCANNER 2 · MONITORAR PREÇOS · 70S";
 profit.textContent="NÃO";
 var x=state.prospectiveTape;
 if(state.prospectiveError){
  signals.textContent="—";marks.textContent="—";
  note.textContent="Falha na observação: "+String(state.prospectiveError).slice(0,150)+
    ". Nenhuma conclusão econômica foi produzida.";
  tbody.innerHTML="<tr><td colspan='6' class='empty'>Coleta indisponível ou incompleta.</td></tr>";
  return;
 }
 if(!x){
  signals.textContent="—";marks.textContent="—";
  note.textContent="Sem janela prospectiva registrada. Clique em SCANNER 2 · MONITORAR PREÇOS · 70S.";
  tbody.innerHTML="<tr><td colspan='6' class='empty'>Nenhum sinal prospectivo.</td></tr>";
  return;
 }
 signals.textContent=String(x.signals||0);marks.textContent=String(x.observed_markouts||0);
 note.textContent="Última coleta: "+String(x.status||"INDETERMINADA")+" · "+
  Number(x.raw_event_count||0)+" eventos · "+Number(x.signals||0)+" sinais · "+
  Number(x.observed_markouts||0)+" preços de outros traders · "+
  (x.full_window_elapsed===true?"janela completa":"JANELA INCOMPLETA")+" · "+
  Number(x.source_trade_messages_seen||0)+" trades recebidos · "+
  Number(x.intentionally_unsampled_trade_messages||0)+" fora dos alvos (contabilizados) · "+
  (x.event_cap_reached?"LIMITE DE EVIDÊNCIAS ALCANÇADO · ":"")+
  (Array.isArray(x.seen_by_wallet)?x.seen_by_wallet.map(function(w){
    return short(w.address,4)+": "+Number(w.buys_seen||0)+" BUY(s), "+
      (w.selected_for_followup?"COM SINAL":"SEM SINAL ELEGÍVEL");
   }).join(" · ")+" · ":"")+
  "trades observados não são preços executáveis, P/L ou prova de lucro.";
 var status={OBSERVED_OTHER_WALLET_TRADE:"COTAÇÃO OUTRA WALLET",
   NO_INDEPENDENT_TRADE_QUOTE:"SEM COTAÇÃO NO INTERVALO",
   WINDOW_CENSORED_BEFORE_TARGET:"JANELA INCOMPLETA",
   NO_TOKEN_STREAM_SLOT:"SEM STREAM DE TOKEN"};
 tbody.innerHTML=(x.followups||[]).flatMap(function(sig){
  return (sig.followups||[]).map(function(row){
   return "<tr><td class='mono' title='"+esc(sig.wallet)+"'>"+esc(short(sig.wallet,5))+
    "</td><td class='mono' title='"+esc(sig.mint)+"'>"+esc(short(sig.mint,5))+
    "</td><td>"+Number(row.target_delay_ms||0)/1000+"s</td><td>"+
    (row.observed_delay_ms==null?"—":Number(row.observed_delay_ms/1000).toFixed(2)+"s")+
    "</td><td>"+(row.markout_pct==null?"—":Number(row.markout_pct).toFixed(2)+"%*")+
    "</td><td>"+esc(status[row.status]||row.status||"INCONCLUSIVO")+"</td></tr>";
  });
 }).join("")||"<tr><td colspan='6' class='empty'>Nenhum BUY elegível na janela. Não prova inatividade.</td></tr>";
}
async function observeProspectiveTape(){
 if(state.probeBusy||state.campaign.running)
  return pulseToast("Outra coleta está em andamento.");
 if(!state.session?.user?.id)return pulseToast("Entre no Pulse antes de iniciar a pesquisa.");
 if(document.visibilityState!=="visible")
  return pulseToast("Mantenha a aba visível durante a coleta prospectiva.");
 var userId=state.session.user.id;
 state.probeBusy="prospective";state.prospectiveError=null;
 var notice=el("prospectiveNote");
 notice.textContent="Coletando 70 segundos: escuta as duas recorrentes e os trades posteriores de cada token; nenhuma ordem será enviada.";
 renderProspectiveTape();
 try{
  var r=await sb.functions.invoke("pulse-prospective-tape",{
   body:{mode:"PROSPECTIVE_OTHER_WALLET_TAPE"}
  });
  if(r.error)throw r.error;
  if(!r.data?.ok||r.data.mode!=="PROSPECTIVE_OTHER_WALLET_TAPE"||
    !r.data.research||r.data.shadow_entries_created!==0||
    r.data.real_orders!==false||r.data.automatic_promotion!==false)
   throw new Error(r.data?.error||"PROSPECTIVE_INVALID_RESPONSE");
  if(state.session?.user?.id!==userId)
   throw new Error("Sessão alterada durante pesquisa; resultado descartado da tela.");
  state.prospectiveTape=r.data.research;
  await refresh();
  pulseToast("Trilha prospectiva registrada: "+
   Number(r.data.research.observed_markouts||0)+" marcações de outros traders. "+
   "Sem negociação real.");
 }catch(e){
  console.error("Pulse prospective tape",e);
  state.prospectiveError=String(e?.message||e||"OBSERVATION_FAILED");
  pulseToast("Pesquisa prospectiva não concluída. Verifique a mensagem no Scanner.");
 }finally{
  state.probeBusy=null;renderProspectiveTape();
 }
}

function renderTargetedObservation(){
 var b=el("targetObserveBtn"),status=el("targetObserveStatus"),table=el("targetObserveRows");
 if(!b||!status||!table)return;
 b.disabled=Boolean(state.campaign.running||state.probeBusy);
 var x=state.targetedObservation;
 if(!x||!Array.isArray(x.observations)){
  status.textContent="Nenhuma observação direcionada registrada. Clique em TOP 2 DO SCANNER 1 · OBSERVAR 30S.";
  table.innerHTML="<tr><td colspan='6' class='empty'>Sem observação direcionada.</td></tr>";
  return;
 }
 var total=x.observations.reduce(function(n,o){return n+Number(o.observed_events||0);},0);
 status.textContent="Última observação "+fmtTime(x.checked_at)+": "+x.observations.length+
   " candidatas C acompanhadas, "+total+" evento(s) únicos observados em 30s. "+
   "Sem promoção, PASS ou execução real. Zero eventos não prova inatividade.";
 table.innerHTML=x.observations.map(function(w){
   return "<tr><td class='mono' title='"+esc(w.address)+"'>"+esc(short(w.address,7))+
    "</td><td>"+esc(String(w.scanner_suggestion||"C"))+" (triagem)</td><td>"+
    Number(w.observed_events||0)+"</td><td>"+
    Number(w.observed_buys||0)+" / "+Number(w.observed_sells||0)+"</td><td>"+
    Number(w.distinct_mints||0)+"</td><td>Somente C · NÃO APROVADA</td></tr>";
 }).join("")||"<tr><td colspan='6' class='empty'>Nenhuma candidata elegível.</td></tr>";
}

function renderTargetedHistory(){
 var summary=el("targetHistorySummary"),table=el("targetHistoryRows");
 if(!summary||!table)return;
 var a=summarizeTargetedHistory(state.targetedHistory,state.scan?.id||null);
 var walletInfo=a.by_wallet.map(function(w){
  return short(w.address,5)+": "+w.buy_windows+"/"+w.windows+
    " janelas com BUY ("+w.buys+" BUYs, "+w.sells+" SELLs)";
 }).join(" · ");
 summary.textContent=a.windows+" janela(s) auditadas do scanner atual, "+
   a.unverified_windows+" incompleta(s). "+(walletInfo||"Ainda sem novas observações verificadas.")+
   ". Repetição observada não é lucro, aprovação ou monitoramento contínuo.";
 table.innerHTML=a.history.slice(0,16).flatMap(function(window){
  return window.observations.map(function(w){
   return "<tr><td>"+fmtTime(window.created_at)+"</td><td class='mono' title='"+
     esc(w.address)+"'>"+esc(short(w.address,6))+"</td><td>"+
     Number(w.observed_events||0)+"</td><td>"+
     Number(w.observed_buys||0)+" / "+Number(w.observed_sells||0)+"</td><td>"+
     Number(w.distinct_mints||0)+"</td><td>OBSERVAÇÃO C</td></tr>";
  });
 }).join("")||"<tr><td colspan='6' class='empty'>Nenhuma janela auditada deste scanner.</td></tr>";
}
function renderTargetedSeries(){
 var info=state.targetedSeries,button=el("targetSeriesBtn"),stop=el("targetSeriesStopBtn"),message=el("targetSeriesStatus");
 if(!button||!stop||!message)return;
 button.disabled=Boolean(info.running||state.probeBusy||state.campaign.running);
 stop.disabled=!info.running||info.stopRequested;
 if(info.running){
  button.textContent="ACOMPANHANDO TOP 2…";
  message.textContent=info.status||"Observação em andamento. Mantenha a aba visível.";
 }else{
  button.textContent="TOP 2 DO SCANNER 1 · 3 JANELAS";
  message.textContent=info.status||"Lote supervisionado: 3 janelas de 30s, com pausas de 30s. Mantenha a aba visível. Não executa em segundo plano.";
 }
}

// Preserve the identity of each observed wallet BUY; the browser cannot
// propose an arbitrary unobserved token to the dedicated buy-only endpoint.
function renderObservedWalletBuys(){
 const select=el("observedWalletBuySelect"),button=el("observedWalletBuysBtn"),
  status=el("observedWalletBuySource");
 if(!select||!button||!status)return;
 button.disabled=!!state.observedWalletBuysBusy;
 const prev=select.value,rows=state.observedWalletBuys||[];
 select.innerHTML=rows.length?rows.map(function(x,i){
  const age=Date.parse(x.received_ts);
  const label=(x.category==="C"?"C · pesquisa":"carteira "+x.category)+
   " · "+short(x.wallet,5)+" · "+short(x.mint,6)+
   " · "+(Number.isFinite(age)?new Date(age).toLocaleDateString("pt-BR"):"sem data");
  return "<option value='"+i+"'>"+esc(label)+"</option>";
 }).join(""):"<option value=''>Nenhuma compra autenticada de carteira habilitada</option>";
 if(rows.length&&/^\d+$/.test(prev)&&Number(prev)<rows.length)select.value=prev;
 else if(rows.length){
  const firstEligible=rows.findIndex(x=>["A","B"].includes(x.category));
  if(firstEligible>=0)select.value=String(firstEligible);
 }
 status.textContent=state.observedWalletBuysBusy?
  "Consultando compras observadas com autorização do usuário…":
  rows.length?rows.length+" compra(s) observada(s) de carteiras habilitadas. "+
   "Inclui histórico; C é apenas pesquisa, não é recomendação. Sem cobertura contínua.":
   "Sem evento BUY recente no recorte consultado para as carteiras do registro. "+
   "Atualize após a próxima janela de coleta.";
 renderBuyOnlyQuote();renderObservedExitQuote();renderJupiterV2Quote();
}
async function loadObservedWalletBuys(){
 if(!state.session?.user?.id||state.observedWalletBuysBusy)return;
 state.atomicBuysUser=null;resetAtomicRoundtrip();
 const owner=state.session.user.id;
 state.observedWalletBuysBusy=true;
 state.buyOnlyQuote=null;state.observedExitQuote=null;state.venueResult=null;state.jupiterV2Quote=null;state.jupiterV2TxPreview=null;
 renderObservedWalletBuys();
 try{
  const wallets=(state.wallets||[]).filter(x=>x.enabled===true&&
   ["A","B","C"].includes(x.category)&&
   /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x.address));
  if(!wallets.length){state.observedWalletBuys=[];return;}
  const categoryByWallet=new Map(wallets.map(x=>[x.address,x.category]));
  const q=await sb.from("pulse_events")
   .select("mint,wallet,side,provider,received_ts")
   .eq("side","BUY").eq("provider","pumpdev")
   .in("wallet",wallets.map(x=>x.address))
   .order("received_ts",{ascending:false}).limit(120);
  if(state.session?.user?.id!==owner)return;
  if(q.error||!Array.isArray(q.data))throw new Error("OBSERVED_WALLET_BUYS_UNAVAILABLE");
  const unique=new Set();
  state.observedWalletBuys=q.data.filter(x=>categoryByWallet.has(x.wallet)&&
   /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x.mint))
   .filter(x=>{const key=x.wallet+":"+x.mint;
     if(unique.has(key))return false;unique.add(key);return true;})
   .slice(0,50).map(x=>({...x,category:categoryByWallet.get(x.wallet)}));
  state.atomicBuysUser=owner;
 }catch(e){
  if(state.session?.user?.id===owner){
   state.observedWalletBuys=[];
   console.error("Observed wallet buy history unavailable",e);
  }
 }finally{
  state.observedWalletBuysBusy=false;renderObservedWalletBuys();renderAtomicRoundtrip();
  void loadAtomicRoundtripResearch({automatic:true});
 }
}
function renderBuyOnlyQuote(){
 const result=el("buyOnlyQuoteResult"),button=el("buyOnlyQuoteBtn"),
  list=el("observedWalletBuySelect");
 if(!result||!button||!list)return;
 const pick=Number(list.value);
 button.disabled=!!state.buyOnlyBusy||!Number.isSafeInteger(pick)||
  !state.observedWalletBuys?.[pick];
 button.textContent=state.buyOnlyBusy?"COTANDO COMPRA…":"COTAR COMPRA DA CARTEIRA";
 const q=state.buyOnlyQuote;
 if(state.buyOnlyBusy){result.textContent="Consultando a Jupiter sem enviar transações…";return;}
 if(!q){result.textContent="Selecione uma compra realmente observada e consulte. "+
  "A cotação não reproduz o preço já pago pela carteira.";return;}
 if(q.status!=="LIVE_INDICATIVE_BUY_ROUTE_ONLY"){
  result.textContent="SEM COTAÇÃO VÁLIDA: "+String(q.status||"FONTE_INDISPONÍVEL")+
   (q.http_status?" (HTTP "+q.http_status+")":"")+
   ". Sem autorização para negociar.";return;
 }
 result.textContent="COMPRA INDICATIVA JUPITER · "+q.stake_sol+" SOL → "+
  q.expected_token_raw+" unidades atômicas de token (mínimo indicado: "+
  q.min_token_raw+"). Slippage: "+q.slippage_bps+" bps. "+
  "Impacto informado: "+(q.price_impact_pct==null?"não verificado":q.price_impact_pct+"%")+
  ". Slot: "+q.context_slot+". "+
  (q.historical_buy_only?"COMPRA HISTÓRICA DA CARTEIRA. ":"")+
  "Taxas de rede e execução NÃO verificadas. NENHUMA COMPRA EXECUTADA.";
}
async function loadBuyOnlyQuote(){
 if(!state.session?.user?.id||state.buyOnlyBusy)return;
 const owner=state.session.user.id,idx=Number(el("observedWalletBuySelect")?.value);
 const target=state.observedWalletBuys?.[idx],
  stake=Number(el("observedWalletBuyStake")?.value);
 if(!target||![0.01,0.05,0.1].includes(stake))return;
 state.buyOnlyQuote=null;state.buyOnlyBusy=true;renderBuyOnlyQuote();
 try{
  const {data,error}=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"quote_buy",mint:target.mint,wallet:target.wallet,stake_sol:stake}});
  if(state.session?.user?.id!==owner)return;
  state.buyOnlyQuote=error?{status:"QUOTE_SERVICE_UNAVAILABLE"}:
   data?.ok===true?data:{status:data?.status||"QUOTE_SERVICE_UNAVAILABLE"};
 }catch(e){
  if(state.session?.user?.id===owner)
   state.buyOnlyQuote={status:"QUOTE_SERVICE_UNAVAILABLE"};
 }finally{state.buyOnlyBusy=false;renderBuyOnlyQuote();}
}
// Point 3/5: validate ability to quote BOTH sell directions for a
// hypothetical position in a token really bought by an observed wallet.
function renderObservedExitQuote(){
 const box=el("observedExitQuoteResult"),button=el("observedExitQuoteBtn"),
  select=el("observedWalletBuySelect");
 if(!box||!button||!select)return;
 const ix=Number(select.value),target=state.observedWalletBuys?.[ix];
 button.disabled=!!state.observedExitBusy||!target;
 button.textContent=state.observedExitBusy?"COTANDO DUAS VENDAS…":"VALIDAR ROTAS DE VENDA";
 const r=state.observedExitQuote;
 if(state.observedExitBusy){
  box.textContent="Jupiter: simulando compra atual → venda da quantidade esperada "+
   "→ venda da quantidade mínima. Nenhum token é adquirido ou vendido.";return;
 }
 if(!r){
  box.textContent="Nenhuma venda validada. Selecione uma compra observada e "+
   "consulte rotas de saída atuais. Isso NÃO testa venda após um fill real.";return;
 }
 if(r.status!=="VALID_INDICATIVE_EXIT_QUOTES"){
  box.textContent="ROTA DE SAÍDA NÃO VALIDADA: "+String(r.status||"DESCONHECIDO")+
   (r.phase?" (etapa: "+r.phase+")":"")+
   (r.http_status?" · HTTP "+r.http_status:"")+
   ". Sem comprovação de que conseguiríamos vender. Nenhuma transação.";return;
 }
 box.textContent="DUAS ROTAS INDICATIVAS DE VENDA VALIDADAS · Entrada hipotética: "+
  r.stake_sol+" SOL → "+r.buy_tokens_raw+" unidades atômicas (mínimo da compra: "+
  r.buy_min_tokens_raw+"). Venda da quantidade esperada: "+r.sell_sol+
  " SOL (mínimo indicado "+r.sell_min_sol+" SOL). "+
  "Venda recotada do mínimo da compra: "+r.minimum_buy_requoted_sell_sol+
  " SOL (mínimo indicado "+r.minimum_buy_requoted_sell_min_sol+" SOL). "+
  "Diferença dos dois limites antes dos custos extras hipotéticos: "+
  r.two_leg_slippage_thresholds_difference_sol+" SOL. "+
  "Intervalo das três consultas: "+r.quote_gap_ms+" ms. "+
  (r.historical_source_only?"Compra histórica da carteira — NÃO É SINAL ATUAL. ":"")+
  "NÃO é fill executado, rentabilidade realizada ou garantia de liquidez futura. "+
  "Taxas de rede/prioridade não medidas; LIVE bloqueado.";
}
async function loadObservedExitQuote(){
 if(!state.session?.user?.id||state.observedExitBusy)return;
 const owner=state.session.user.id,ix=Number(el("observedWalletBuySelect")?.value);
 const target=state.observedWalletBuys?.[ix],
  stake=Number(el("observedWalletBuyStake")?.value);
 if(!target||![0.01,0.05,0.1].includes(stake))return;
 state.observedExitQuote=null;state.observedExitBusy=true;renderObservedExitQuote();
 try{
  const {data,error}=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"quote_exit",mint:target.mint,wallet:target.wallet,stake_sol:stake}});
  if(state.session?.user?.id!==owner)return;
  state.observedExitQuote=error?{status:"QUOTE_SERVICE_UNAVAILABLE"}:
   data?.ok===true?data:{status:data?.status||"QUOTE_SERVICE_UNAVAILABLE"};
 }catch(e){
  if(state.session?.user?.id===owner)
   state.observedExitQuote={status:"QUOTE_SERVICE_UNAVAILABLE"};
 }finally{state.observedExitBusy=false;renderObservedExitQuote();}
}
// Read-only Pump.fun/PumpSwap on-chain state: NOT a swap or a fill.
// Jupiter V2 Meta-Aggregator is the preferred route. Two quote-only
// requests: hypothetical BUY then hypothetical SELL, no taker or signature.
function renderJupiterV2CostStudy(r){
 const out=el("jupiterV2CostResult");if(!out)return;
 if(state.jupiterV2Busy){out.textContent="Consultando cotação V2 e metadados on-chain. SHADOW apenas.";return;}
 if(!r){out.textContent="Aguardando três cotações indicativas e identificação do token.";return;}
 const c=r.cost_study,ready=r.execution_readiness,mint=r.mint_profile;
 if(r.status!=="V2_TWO_INDICATIVE_QUOTES"||!c||c.status!=="PARTIAL"){
  out.textContent="BLOCKED · Não há dados suficientes para custo por rota: "+
   String(r.status||"INDEFINIDO")+
   (r.phase?" · fase "+r.phase:"")+
   (r.http_status?" · HTTP "+r.http_status:"")+
   ". Sem simular custo ou capacidade de venda inexistentes.";
  return;
 }
 const profile=mint?.decimals_verified?
  (String(mint.decimals)+" decimais verificados · "+String(mint.token_program)+
   " · taxa de transferência: "+String(mint.transfer_fee_status||"NÃO_VERIFICADA")):
  "decimais não verificados ("+String(mint?.status||"MINT_STATUS_UNAVAILABLE")+")";
 const minCondition=c.min_buy_sell_status==="THIRD_INDICATIVE_EXIT_VALIDATED"?
  "KNOWN (cotação indicativa independente da venda mínima)":
  c.min_buy_sell_status==="V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE"?
   "UNINFORMATIVE: Jupiter não forneceu limite menor de compra":
   "MISSING/BLOCKED";
 const amount=c.min_buy_sell_sol?c.min_buy_sell_sol+" SOL":"—";
 const scenarios=(c.scenarios||[]).map(s=>
  s.name+": "+s.quote_out_minus_stake_after_hypothesis_sol+" SOL (hipótese)").join(" | ");
 const rent=c.external_costs?.ata_creation_rent;
 const rentText=rent?.legacy_token_account_165b_rent_lamports?
  rent.legacy_token_account_165b_rent_lamports+
  " lamports de reserva condicional; conta do usuário não verificada":"MISSING";
 out.textContent="KNOWN/INDICATIVE · Compra: "+r.buy_router+
  "; venda: "+r.sell_router+
  "; plataforma Jupiter (bps, não taxa total da pool): compra "+
  String(r.buy_platform_fee_bps??"MISSING")+", venda "+
  String(r.sell_platform_fee_bps??"MISSING")+".\n"+
  "Mint on-chain: "+profile+". Quantidade esperada: "+
  String(r.hypothetical_buy_tokens??r.buy_tokens_raw)+
  "; mínima: "+String(r.hypothetical_min_buy_tokens??r.buy_min_tokens_raw)+".\n"+
  "Venda da compra mínima: "+minCondition+" · retorno "+amount+
  ". Menor saída indicada NÃO garante fill.\n"+
  "Diferença roundtrip cotada (sem despesas externas): "+
  c.indicative_quote_roundtrip_difference_sol+" SOL.\n"+
  "ESTIMATED/HYPOTHETICAL · "+scenarios+".\n"+
  "ATA/rent: "+rentText+
  ". Taxa Token-2022: "+String(c.external_costs?.token2022_transfer_fee?.status||"MISSING")+
  ". PRIORIDADE / JITO / falhas / MEV: MISSING; não deduzidos como custos observados.\n"+
  "EXPLÍCITO: "+String(ready?.status||"FILL_NOT_VERIFIED")+
  " · cobertura "+String(ready?.study_coverage||"PARTIAL")+
  " · idade da quote de venda "+String(ready?.quote_age_on_response_ms??"—")+
  " ms; limite de pesquisa 5000ms · blockers: "+
  (Array.isArray(ready?.blockers)?ready.blockers.join(", "):"sem prova de execução")+
  ". Nenhuma ordem ou venda real.";
}

function renderJupiterV2Quote(){
 const out=el("jupiterV2RouteResult"),btn=el("jupiterV2RouteBtn"),
  pick=el("observedWalletBuySelect");
 if(!out||!btn||!pick)return;
 const target=state.observedWalletBuys?.[Number(pick.value)];
 btn.disabled=!!state.jupiterV2Busy||!target;
 btn.textContent=state.jupiterV2Busy?
  "COTANDO JUPITER V2…":"COTAR COMPRA + VENDA NA JUPITER V2";
 const r=state.jupiterV2Quote;
 renderJupiterV2CostStudy(r);
 renderJupiterV2TxPreview();
 if(state.jupiterV2Busy){out.textContent="Buscando rotas pela Jupiter V2. Nenhuma transação será montada ou enviada.";return;}
 if(!r){out.textContent="Selecione uma compra observada acima para consultar agora. "+
   "A rota é cotação de pesquisa, não execução real.";return;}
 if(r.status!=="V2_TWO_INDICATIVE_QUOTES"){
  out.textContent="JUPITER V2 AINDA NÃO VALIDADA: "+String(r.status||"INDEFINIDO")+
   (r.phase?" · etapa "+r.phase:"")+(r.http_status?" · HTTP "+r.http_status:"")+
   ". Sem operação. Se o token não tiver rota de ida e volta, não há preço confirmado.";return;
 }
 const sol=raw=>{
  try{
   const n=BigInt(String(raw)),a=n<0n?-n:n;
   return (n<0n?"−":"")+(a/1000000000n)+"."+
    String(a%1000000000n).padStart(9,"0")+" SOL";
  }catch{return "indisponível";}
 };
 out.textContent="JUPITER V2 · COMPRA E VENDA INDICATIVAS · entrada "+
  r.stake_sol+" SOL · compra "+r.buy_tokens_raw+" unidades atômicas "+
  "(mínimo indicado "+r.buy_min_tokens_raw+") · rota compra "+r.buy_router+
  " · venda estimada "+sol(r.sell_sol_raw)+" (mínimo "+sol(r.sell_min_sol_raw)+
  ") · rota venda "+r.sell_router+" · diferença antes de custos externos "+
  sol(r.roundtrip_diff_lamports)+". "+
  "Taxas Jupiter reportadas (bps): compra "+String(r.buy_fee_bps??"indisponível")+
  ", venda "+String(r.sell_fee_bps??"indisponível")+
  "; ISSO NÃO é o total de taxas do DEX. Rede, prioridade, rent e execução "+
  "não estão comprovados. "+(r.historical_buy_only?
  "COMPRA HISTÓRICA, NÃO É SINAL ATUAL. ":"")+
  "SHADOW somente: nenhuma ordem real.";
}
async function loadJupiterV2Quote(){
 if(!state.session?.user?.id||state.jupiterV2Busy)return;
 const owner=state.session.user.id,
  selected=state.observedWalletBuys?.[Number(el("observedWalletBuySelect")?.value)],
  amount=Number(el("observedWalletBuyStake")?.value);
 if(!selected||![0.01,0.05,0.1].includes(amount))return;
 state.jupiterV2Busy=true;state.jupiterV2Quote=null;renderJupiterV2Quote();
 try{
  const r=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"quote_jupiter_v2",wallet:selected.wallet,mint:selected.mint,
    stake_sol:amount}});
  if(state.session?.user?.id!==owner)return;
  const current=state.observedWalletBuys?.[Number(el("observedWalletBuySelect")?.value)];
  if(current?.mint!==selected.mint||current?.wallet!==selected.wallet||
     Number(el("observedWalletBuyStake")?.value)!==amount)return;
  state.jupiterV2Quote=r.error?{status:"V2_SERVICE_UNAVAILABLE"}:
   r.data?.ok===true?r.data:{status:r.data?.status||"V2_SERVICE_UNAVAILABLE"};
 }catch(_err){
  if(state.session?.user?.id===owner)
   state.jupiterV2Quote={status:"V2_SERVICE_UNAVAILABLE"};
 }finally{state.jupiterV2Busy=false;renderJupiterV2Quote();}
}
// Separate research-wallet registry: never insert it into monitored pulse_wallets.
function renderSavedResearchWallets(){
 const sel=el("jupiterV2ResearchWalletSelect"),
  out=el("jupiterV2ResearchWalletStatus"),input=el("jupiterV2TxTaker");
 if(!sel||!out||!input)return;
 const rows=(state.researchWallets||[]).filter(w=>w.network==="solana"&&
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w.address));
 const current=input.value.trim();
 sel.innerHTML=rows.length?
  rows.map(w=>"<option value='"+esc(w.address)+"'>"+
   esc(w.label)+" · "+esc(short(w.address,5))+"</option>").join(""):
  '<option value="">Nenhuma carteira salva</option>';
 sel.disabled=state.researchWalletsBusy||!rows.length;
 const preferred=rows.find(w=>w.is_default===true)||rows[0];
 if(!current&&preferred)input.value=preferred.address;
 const matched=rows.find(w=>w.address===input.value.trim());
 if(matched)sel.value=matched.address;
 else if(rows.length)sel.selectedIndex=-1;
 out.textContent=state.researchWalletsBusy?
  "Consultando carteiras de laboratório da sua conta…":
  rows.length?rows.length+" carteira(s) salva(s) apenas para sua conta. "+
   "Endereço público de pesquisa; nenhuma assinatura ou conexão.": 
  "Nenhuma carteira de laboratório cadastrada para esta conta. Digite um endereço público Solana.";
}
async function loadResearchWallets(){
 if(!state.session?.user?.id||state.researchWalletsBusy)return;
 state.atomicWalletsUser=null;resetAtomicRoundtrip();
 const userId=state.session.user.id;
 state.researchWalletsBusy=true;
 renderSavedResearchWallets();
 try{
  const {data,error}=await sb.from("pulse_research_wallets")
   .select("address,label,network,is_default")
   .eq("network","solana").order("is_default",{ascending:false})
   .order("created_at",{ascending:true}).limit(20);
  if(state.session?.user?.id!==userId)return;
  if(error||!Array.isArray(data))throw Error("Carteiras salvas indisponíveis.");
  state.researchWallets=data.filter(w=>w&&typeof w.address==="string");
  state.atomicWalletsUser=userId;
 }catch{
  if(state.session?.user?.id===userId){
   state.researchWallets=[];
   const out=el("jupiterV2ResearchWalletStatus");
   if(out)out.textContent="Não foi possível carregar carteiras da conta. Você ainda pode colar um endereço público.";
  }
 }finally{
  state.researchWalletsBusy=false;
  if(state.session?.user?.id===userId){
   renderSavedResearchWallets();renderAtomicRoundtrip();
   void loadAtomicRoundtripResearch({automatic:true});
  }
 }
}
function renderJupiterV2TxPreview(){
 const out=el("jupiterV2TxResult"),btn=el("jupiterV2TxPreviewBtn"),
  picker=el("observedWalletBuySelect");
 if(!out||!btn||!picker)return;
 const selected=state.observedWalletBuys?.[Number(picker.value)];
 btn.disabled=state.jupiterV2TxBusy||!selected;
 btn.textContent=state.jupiterV2TxBusy?
  "CONSULTANDO TAXAS SEM OPERAR…":"SIMULAR TAXAS SEM OPERAR";
 if(state.jupiterV2TxBusy){
  out.textContent="Pedindo à Jupiter uma transação NÃO assinada e consultando RPC. Nenhuma operação será enviada.";
  return;
 }
 const r=state.jupiterV2TxPreview;
 if(!r){out.textContent="Aguardando teste. Será usado apenas o endereço público informado, sem conectar ou assinar pela carteira externa.";return;}
 if(r.status!=="UNSIGNED_TRANSACTION_RESEARCH_ONLY"){
  const reason=String(r.status||"RESPOSTA_INDISPONIVEL");
  const friendly={
   RESEARCH_TAKER_NOT_ON_CURVE:"O endereço público informado não pertence à curva Ed25519.",
   RESEARCH_TAKER_INVALID:"Confira o endereço público Solana.",
   RESEARCH_PUBLIC_TAKER_REQUIRED:"A carteira de pesquisa precisa ser separada da carteira monitorada.",
   ORDER_NOT_ASSEMBLED:"A Jupiter não conseguiu montar a transação; motivo não confirmado.",
   ORDER_ERROR_UNCLASSIFIED:"A Jupiter retornou um erro sem classificação documentada.",
   ORDER_INSUFFICIENT_INPUT_FUNDS:"Jupiter informa que falta saldo do token de entrada nesta carteira de laboratório. Não deposite dinheiro para este teste.",
   ORDER_INSUFFICIENT_SOL_FOR_GAS:"Jupiter informa que não há SOL suficiente para as taxas de rede. Não deposite dinheiro para este teste.",
   ORDER_BELOW_GASLESS_MINIMUM:"Jupiter informa que o valor está abaixo do mínimo para operação gasless.",
   ORDER_JUPITERZ_INSUFFICIENT_FUNDS:"JupiterZ informa saldo insuficiente para preparar a troca. Não deposite dinheiro para este teste.",
   ORDER_JUPITERZ_TOKEN_ACCOUNT_MISSING:"JupiterZ informa que falta uma conta de token associada.",
   ORDER_JUPITERZ_TRANSACTION_BUILD_FAILED:"JupiterZ não conseguiu montar a transação a partir da cotação.",
   NO_TRANSACTION_WITH_TAKER:"A Jupiter devolveu uma cotação, mas nenhuma transação montada.",
   QUOTE_WITHOUT_BUILDABLE_TRANSACTION:"A Jupiter não devolveu uma transação montável para esta carteira.",
   TRANSACTION_PREVIEW_NOT_VALIDATED:"A estrutura da transação não passou na auditoria.",
   V2_PROVIDER_RATE_LIMITED:"A Jupiter limitou a consulta. Nenhuma operação ocorreu."
  }[reason];
  out.textContent="NÃO VALIDADO · "+(friendly||reason)+
   ". A pesquisa permanece SHADOW ONLY; nenhuma transação enviada.";
  return;
 }
 const tx=r.transaction_meta||{},fee=r.rpc_fee_for_message||{},sim=r.rpc_simulation||{};
 out.textContent="PRÉVIA SEM ASSINATURA · Rota Jupiter: "+
  String(r.order_router||"NÃO VERIFICADA")+
  " · instruções compiladas: "+String(tx.compiled_instructions??"—")+
  " · assinaturas exigidas: "+String(tx.required_signatures??"—")+
  " · tabelas de endereços: "+String(tx.address_lookup_tables??"—")+
  " · tamanho da mensagem: "+String(tx.message_bytes??"—")+" bytes.\n"+
  "Taxa estimada pelo RPC: "+(fee.lamports!=null?fee.lamports+" lamports":"NÃO DISPONÍVEL")+
  " · simulação: "+String(sim.status||"NÃO DISPONÍVEL")+
  " · unidades computacionais: "+String(sim.compute_units_consumed??"NÃO VERIFICADAS")+
  ".\nSem assinatura, sem envio, sem saldo/fill comprovado. Isso NÃO fecha 5/5 sozinho.";
 const detail=r.message_fee_breakdown;
 if(detail){
  const fmt=x=>x===null||x===undefined?"NÃO VERIFICADO":String(x);
  out.textContent+="\n\nDECOMPOSIÇÃO DA TAXA DA COMPRA (MENSAGEM V0)"+
   "\nEstimativa RPC: "+fmt(detail.rpc_estimated_total_lamports)+
   " lamports · base teórica de assinaturas: "+
   fmt(detail.signature_base_hypothesis_lamports)+" lamports."+
   "\nPrioridade calculada: "+fmt(detail.calculated_priority_lamports)+
   " lamports · limite de CU solicitado: "+
   fmt(detail.requested_compute_unit_limit)+
   " · consumo na simulação: "+fmt(detail.used_compute_units)+" CU."+
   "\nConferência RPC × orçamento: "+
   (detail.fee_reconciled===true?"VALORES RECONCILIADOS":"AINDA NÃO RECONCILIADA")+
   " · chamadas ATA diretas visíveis: "+fmt(detail.ata_program_top_level_calls)+
   ". Contas, rent, tips, chamadas internas e execução real não comprovados.";
 }
 const ata=r.ata_account_audit;
 if(ata){
  const show=x=>x===null||x===undefined?"NÃO VERIFICADO":String(x);
  const checked=Number(ata.verified_ata_destinations||0);
  const unresolved=Number(ata.unresolved_ata_calls||0);
  const status=String(ata.status||"INDETERMINADO");
  const reason=Object.entries(ata.unresolved_reason_counts||{})
   .map(([code,count])=>String(code)+": "+String(count)).join(", ");
  out.textContent+="\n\nAUDITORIA ATA / RESERVA DE SOL (SEM OPERAR)"+
   "\nChamadas ATA na mensagem: "+show(ata.top_level_ata_calls)+
   " · endereços associados verificados: "+show(ata.verified_ata_destinations)+
   " · não resolvidos: "+show(ata.unresolved_ata_calls)+"."+
   "\nResolução das tabelas de endereços: "+
   show(ata.lookup_resolution_status)+
   (unresolved>0&&reason?" · motivos: "+reason:"")+
   "."+
   "\nContas existentes no snapshot RPC: "+
   (checked===0&&unresolved>0?"NÃO CONSULTADAS":show(ata.already_existing_token_accounts))+
   " · ausentes: "+
   (checked===0&&unresolved>0?"NÃO CONSULTADAS":show(ata.missing_token_accounts_at_rpc_snapshot))+"."+
   "\nRent condicional em contas SPL tradicionais ausentes: "+
   show(ata.legacy_conditional_rent_lamports)+
   " lamports (reserva potencialmente recuperável, NÃO taxa de swap)."+
   "\nContas Token-2022 ausentes: "+
   (checked===0&&unresolved>0?"NÃO CONSULTADAS":show(ata.missing_token2022_accounts))+
   " · tamanho(s) de conta verificado(s): "+
   (ata.token2022_account_size_bytes_verified?.length?
    ata.token2022_account_size_bytes_verified.join(", ")+" bytes":"NÃO VERIFICADO")+
   " · rent condicional Token-2022: "+
   show(ata.token2022_conditional_rent_lamports)+" lamports."+
   "\nTOTAL DE RESERVA CONDICIONAL (não é taxa de swap): "+
   show(ata.total_conditional_ata_reserve_lamports)+
   " lamports · cobertura: "+show(ata.reserve_coverage)+"."+
   (ata.payer_audit?
    "\nPAGADOR DAS ATAS (mensagem não assinada): "+
    show(ata.payer_audit.missing_atas_paid_by_research_taker_in_message)+
    " conta(s) atribuída(s) à carteira de pesquisa; reserva condicional: "+
    show(ata.payer_audit.research_taker_reserve_lamports)+" lamports."+
    "\nOutros pagadores/signatários: "+
    show(ata.payer_audit.missing_atas_paid_by_other_required_signer)+
    " · pagador não verificado: "+
    show(ata.payer_audit.missing_atas_with_unverified_payer)+
    " · classificação: "+show(ata.payer_audit.status)+
    ". Não comprova débito, assinatura nem financiamento.":"")+
   "\nEstado da auditoria: "+status+
   ". Sem prova de cobrança, criação efetiva, quem financiaria o rent ou recuperação.";
 }
 const a=r.roundtrip_cost_audit;
 if(a?.status==="PARTIAL_BUY_SIMULATED_SELL_INDICATIVE"){
  out.textContent+="\n\nAUDITORIA COMPRA → VENDA (HIPOTÉTICA)"+
   "\nEntrada: "+String(a.buy?.input_sol||"—")+" SOL"+
   " · taxa da mensagem de compra estimada pelo RPC: "+
   String(a.buy?.estimated_message_fee_sol||"—")+" SOL."+
   "\nVenda COTADA (não executada): "+String(a.hypothetical_exit?.expected_sol||"—")+
   " SOL · limite indicado: "+String(a.hypothetical_exit?.quote_minimum_sol||"—")+
   " SOL · roteador: "+String(a.hypothetical_exit?.router||"—")+"."+
   "\nDiferença após taxa estimada da compra: "+
   String(a.indicative_spread?.after_estimated_buy_message_fee_sol||"—")+" SOL."+
   "\nCenário ilustrativo com taxa-base de 5.000 lamports na venda: "+
   String(a.indicative_spread?.after_buy_fee_and_hypothetical_exit_base_sol||"—")+
   " SOL. Essa taxa de saída NÃO foi medida."+
   "\nSaída após compra mínima: "+(a.hypothetical_exit?.min_buy_exit_status===
    "EXPECTED_AND_MINIMUM_BUY_QUOTES"?
    String(a.hypothetical_exit?.min_buy_exit_expected_sol||"—")+" SOL (cotação indicativa)":
    "SEM COTAÇÃO COMPROVADA")+
   ".\nPENDENTE: taxa/simulação de venda real, rent/ATA, prioridade, tips, "+
   "taxa de transferência aplicável, falhas, MEV e slippage realizado."+
   "\nCUSTO TOTAL E P/L EXECUTÁVEL: NÃO VALIDADOS.";
 }else if(a){
  out.textContent+="\n\nAUDITORIA DE VENDA: BLOQUEADA · "+
   String(a.reason||"SEM ROTA ATUAL")+"; não atribuímos taxa de saída inventada.";
 }
}
async function loadJupiterV2TxPreview(){
 if(!state.session?.user?.id||state.jupiterV2TxBusy)return;
 const publicTaker=String(el("jupiterV2TxTaker")?.value||"").trim();
 const chosen=state.observedWalletBuys?.[Number(el("observedWalletBuySelect")?.value)];
 const amount=Number(el("observedWalletBuyStake")?.value);
 if(!chosen||![0.01,0.05,0.1].includes(amount)){
  state.jupiterV2TxPreview={status:"SELECIONE_COMPRA_OBSERVADA"};
  renderJupiterV2TxPreview();return;
 }
 if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(publicTaker)||
  publicTaker===chosen.wallet||publicTaker===chosen.mint){
  state.jupiterV2TxPreview={status:"RESEARCH_TAKER_INVALID"};
  renderJupiterV2TxPreview();return;
 }
 const userId=state.session.user.id;
 state.jupiterV2TxBusy=true;state.jupiterV2TxPreview=null;
 renderJupiterV2TxPreview();
 try{
  const {data,error}=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"preview_jupiter_v2_transaction",
    wallet:chosen.wallet,mint:chosen.mint,stake_sol:amount,
    research_taker:publicTaker,research_only:true}
  });
  if(state.session?.user?.id!==userId)return;
  const now=state.observedWalletBuys?.[Number(el("observedWalletBuySelect")?.value)];
  if(now?.mint!==chosen.mint||now?.wallet!==chosen.wallet||
    Number(el("observedWalletBuyStake")?.value)!==amount||
    String(el("jupiterV2TxTaker")?.value||"").trim()!==publicTaker)return;
  state.jupiterV2TxPreview=error?{status:"V2_PREVIEW_SERVICE_UNAVAILABLE"}:
   data?.ok===true?data:{status:data?.status||"V2_PREVIEW_SERVICE_UNAVAILABLE"};
 }catch{
  if(state.session?.user?.id===userId)
   state.jupiterV2TxPreview={status:"V2_PREVIEW_SERVICE_UNAVAILABLE"};
 }finally{
  state.jupiterV2TxBusy=false;renderJupiterV2TxPreview();
 }
}
function resetAtomicRoundtrip(){
 state.atomicRequest++;state.atomicRoundtrip=null;state.atomicBusy=false;
 renderAtomicRoundtrip();
}
function atomicSelectedBuy(){
 const value=el("observedWalletBuySelect")?.value;
 return typeof value==="string"&&/^\d+$/.test(value)?state.observedWalletBuys?.[Number(value)]:null;
}
function renderAtomicRoundtrip(){
 const out=el("atomicRoundtripResult"),button=el("atomicRoundtripBtn");
 if(!out)return;
 const user=state.session?.user?.id,target=atomicSelectedBuy();
 const ready=user&&state.atomicBuysUser===user&&state.atomicWalletsUser===user&&
  target&&["A","B"].includes(target.category)&&
  state.researchWallets.filter(w=>w.network==="solana"&&w.is_default===true).length===1;
 if(button){button.disabled=state.atomicBusy||!ready;button.textContent=state.atomicBusy?
  "SIMULANDO SEQUÊNCIA…":"TESTAR COMPRA → VENDA SEM OPERAR";}
 if(state.atomicBusy){out.textContent="Buscando rotas menores, montando dois swaps Jupiter V2 Metis e simulando a sequência sem assinatura ou envio. Entrada de laboratório: 0,01 SOL.";return;}
 const d=state.atomicRoundtrip;
 if(!d){out.textContent=ready?
  "Teste encadeado ainda não consultado. A origem é o BUY selecionado de carteira A/B habilitada; a carteira usada é a de laboratório padrão salva. Sem movimentar saldo.":
  "Aguardando BUY observado de carteira A/B habilitada e carteira de laboratório padrão da sua conta.";return;}
 const gate=d.research_gate,researchComplete=gate?.version==="SHADOW_COST_READINESS_GATE_V1"&&
  gate.status==="SHADOW_COST_READINESS_VALIDATED"&&gate.scope==="METIS_BUILD_OBSERVED_ROUTE_AT_SIMULATION_TIME"&&
  gate.research_points===5&&gate.fifth_point_validated===true&&gate.passed_checks===5&&gate.total_checks===5&&
  Array.isArray(gate.pending_checks)&&gate.pending_checks.length===0&&
  ["approvedForTrading","execution_proven","costsComplete","fillVerified","actual_paid","signed","broadcast"].every(k=>gate[k]===false);
 out.textContent="LABORATÓRIO · COMPRA → VENDA NA MESMA SIMULAÇÃO"+
  (researchComplete?"\nPreço Executável · pesquisa SHADOW: 5/5 — custos e condições da venda validados nesta amostra.":
   "\nPreço Executável · pesquisa SHADOW: 4/5 · quinto ponto: custos e condição da venda.")+
  (researchComplete?"\n✅ Origem e rotas verificadas · ✅ Mensagem e taxa · ✅ Reservas e mints · ✅ Caixa e movimentos · ✅ Custos próprios e bloqueio da venda isolada.":"")+
  (gate?.sample_observed_at?"\nEvidência da amostra: "+String(gate.sample_observed_at)+" · Metis /build, sem execução real.":"")+
  "\nResultado: "+String(d.status||"NÃO VERIFICADO")+
  "\nEtapa bloqueada: "+String(d.failed_stage||
   (d.status==="ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR"?"NENHUMA":"NÃO IDENTIFICADA"))+
  (d.builds_verified===2?" · Jupiter: compra e venda verificadas (HTTP 200)":
   " · HTTP do provider: "+String(d.provider_http_status??"NÃO REGISTRADO")+
   " · motivo classificado: "+String(d.provider_reason||"NÃO VERIFICADO"))+
  (d.compiler_status?"\nMontagem conjunta: "+String(d.compiler_status):"")+
  (Number.isSafeInteger(d.composition?.total_accounts)?"\nContas únicas: "+
   String(d.composition.total_accounts)+" / "+String(d.composition.account_limit):"")+
  (Number.isSafeInteger(d.composition?.transaction_bytes)?" · tamanho calculado: "+
   String(d.composition.transaction_bytes)+" / "+String(d.composition.transaction_byte_limit)+" bytes":"")+
  (Array.isArray(d.route_search_attempts)?"\nBusca automática: "+String(d.route_search_attempts.length)+
   " perfil(is) · "+(d.route_search_exhausted?"nenhuma mensagem coube nos limites":
    "perfil avaliado: "+String(d.selected_route_profile||"NÃO SELECIONADO")):"")+
  "\nOrigem: BUY observado com verificação por usuário e registro de carteira habilitada."+
  "\nSOL nativo consultado: "+(d.native_sol?.balance_proven?
   String(d.native_sol.sol)+" SOL":"NÃO VERIFICADO")+
  "\nInstruções de rotas verificadas: "+String(d.builds_verified??0)+" de 2"+
  " · mensagem conjunta: "+(d.message_built?"montada sem assinatura":"não montada")+
  "\nSimulação: "+String(d.simulation||"NÃO REALIZADA")+
  (d.simulation_error?" · erro RPC: "+String(d.simulation_error.kind)+
   (d.simulation_error.instruction_index!=null?" · instrução "+String(d.simulation_error.instruction_index):"")+
   (d.simulation_error.error_name?" · "+String(d.simulation_error.error_name):"")+
   (d.simulation_error.custom_code!=null?" · código "+String(d.simulation_error.custom_code):""):"")+
  "\nTaxa RPC da mensagem CONJUNTA: "+String(d.rpc_fee_lamports??"NÃO MEDIDA")+" lamports · taxa paga: nenhuma"+
  "\nAuditoria de custos da mensagem: "+String(d.cost_audit?.status||"NÃO COLETADA")+
  "\nReserva condicional para ATAs ausentes: "+
   String(d.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports??"NÃO VERIFICADA")+" lamports · reserva, não taxa paga"+
  (d.cost_audit?.lifecycle?"\nSequência de contas: "+String(d.cost_audit.lifecycle.creation_funding_events)+
   " criação(ões) com financiamento · "+String(d.cost_audit.lifecycle.return_to_owner_events)+
   " devolução(ões) condicional(is) · pico só de rent: "+String(d.cost_audit.lifecycle.peak_rent_only_lamports)+
   " lamports · rent não devolvido na mensagem: "+String(d.cost_audit.lifecycle.rent_not_returned_to_owner_in_message_lamports):"")+
  "\nTaxas de transferência dos tokens: "+String(d.cost_audit?.transfer_fees?.status||"NÃO VERIFICADAS")+
  "\nContas após a simulação: "+String(d.cost_audit?.post_simulation?.status||"NÃO OBSERVADAS")+
  "\nConciliação de SOL na mesma VM: "+String(d.cash_audit?.status||"NÃO COLETADA")+
  " · movimentos internos: "+String(d.cash_audit?.trace_status||"NÃO COLETADOS")+
  (d.cash_audit?.balances_reconciled?"\nDébito de caixa na VM: "+String(d.cash_audit.owner_native_cash_debit_lamports)+
   " lamports · variação nas ATAs verificadas: "+String(d.cash_audit.owned_ata_address_lamports_delta??"NÃO VERIFICADA")+
   " · restante após taxa e variação das ATAs: "+String(d.cash_audit.owner_cash_debit_less_fee_and_ata_delta??"NÃO VERIFICADO")+
   " (não é lucro; tokens residuais não avaliados)":"")+
  (d.cash_audit?.known_movements?"\nFinanciamento de ATAs identificado nas instruções: "+
   String(d.cash_audit.known_movements.owner_ata_funding_lamports)+" lamports · devolução desse financiamento na VM: "+
   String(d.cash_audit.known_movements.owner_message_funded_ata_returns_lamports??"NÃO CONCILIADA"):"")+
  (d.cash_audit?.known_movements?"\nCriação de outras contas financiada pela carteira: "+
   String(d.cash_audit.known_movements.owner_other_account_creation_lamports)+
   " lamports · variação final nesses endereços: "+String(d.cash_audit.owner_funded_other_account_address_lamports_delta??"NÃO MEDIDA")+
   " (não comprova valor recuperável)":"")+
  (d.cash_audit?.trace_reconciled&&d.cash_audit.known_movements?.reconstructed_owner_peak_debit_lamports!=null?
   "\nPico reconstruído dos movimentos conhecidos, incluindo outras criações: "+
   String(d.cash_audit.known_movements.reconstructed_owner_peak_debit_lamports)+
   " lamports · não mede escritas diretas intermediárias que se anulem.":"")+
  (d.cash_audit?.trace_diagnostics&&!d.cash_audit.trace_reconciled?
   "\nPendência dos movimentos: "+String(d.cash_audit.trace_diagnostics.unmatched_balance_accounts)+
   " saldo(s) sem atribuição · instruções sem leitura: "+String(
    d.cash_audit.trace_diagnostics.invalid_top_instructions+d.cash_audit.trace_diagnostics.invalid_inner_instructions)+
   " · grupos/pilha/identidades inválidos: "+String(d.cash_audit.trace_diagnostics.invalid_inner_groups+
    d.cash_audit.trace_diagnostics.invalid_stack_heights+d.cash_audit.trace_diagnostics.invalid_ata_calls+
    d.cash_audit.trace_diagnostics.token_identity_conflicts):"")+
  (d.cost_summary?.stake_plus_network_and_conditional_rent_lamports!=null?
   "\nEntrada + rede + pico condicional de rent: "+String(d.cost_summary.stake_plus_network_and_conditional_rent_lamports)+
   " lamports · soma dos componentes conhecidos, não custo integral":"")+
  (d.cost_audit?.diagnostics?"\nVerificação da reserva: contas="+String(d.cost_audit.diagnostics.ata_rpc_status)+
   (d.cost_audit.diagnostics.ata_rpc_http_status?" (HTTP "+String(d.cost_audit.diagnostics.ata_rpc_http_status)+")":"")+
   " · pendências nas instruções="+String(d.cost_audit.diagnostics.unresolved_calls)+
   " · contas não reconhecidas="+String(d.cost_audit.diagnostics.invalid_prestate_accounts??"NÃO VERIFICADO")+
   " · pagadores não confirmados="+String(d.cost_audit.diagnostics.unverified_payer_accounts??"NÃO VERIFICADO")+
   " · leitura dos mints="+String(d.cost_audit.diagnostics.mint_rpc_status||"NÃO VERIFICADA")+
   " · tamanhos de rent confirmados="+String(d.cost_audit.diagnostics.rent_sizes_verified?.join(", ")||"NENHUM")+
   " · ATAs com rent específico="+String(d.cost_audit.diagnostics.ata_sizes_verified??"NÃO VERIFICADO")+
   " / "+String(d.cost_audit.diagnostics.unique_atas??"NÃO VERIFICADO")+
   (d.cost_audit.diagnostics.ata_sizes_unverified>0?" · pendência: dimensão ou rent de conta Token-2022 não confirmado":""):"")+
  "\nVenda isolada Metis: "+String(d.isolated_sell?.status||"NÃO AVALIADA")+
  " · taxa da mensagem isolada: "+String(d.isolated_sell?.rpc_fee_lamports??"NÃO MEDIDA")+" lamports (estimada, não paga)"+
  "\nReserva de ATAs da mensagem SELL isolada: "+String(d.isolated_sell?.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports??"NÃO VERIFICADA")+
   " lamports · condicional, sem persistência de tokens"+
  (d.isolated_sell?.cost_summary?.stake_plus_network_and_conditional_rent_lamports!=null?
   "\nRede + pico condicional de contas da saída: "+String(d.isolated_sell.cost_summary.stake_plus_network_and_conditional_rent_lamports)+
   " lamports · exige também o inventário do token; não é custo integral":"")+
  (d.isolated_sell?"\nCondição da venda isolada: "+String(d.isolated_sell.inventory_condition||"NÃO VERIFICADA")+
   " · simulação: "+String(d.isolated_sell.simulation||"NÃO REALIZADA")+
   " · escopo: Metis /build; custos de /order continuam separados":"")+
  (d.isolated_sell?.inventory_condition==="BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY"?
   "\nVenda isolada bloqueada: o token dessa rota não está na carteira no saldo inicial consultado.":"")+
  (researchComplete?"\nPesquisa de custos e condições concluída para a rota observada. Custos de execução futura, fill e lucro continuam sem comprovação.":
   "\nCustos integrais: ainda não comprovados; criações internas de contas, débitos de transferências e venda separada mantêm limites próprios.")+
  "\nEsse teste usa Metis /build. Não comprova uma venda separada por /order, saldo de tokens persistido, fill ou lucro."+
  (researchComplete?"\n5/5 PESQUISA DE CUSTO/READINESS · SHADOW ONLY. Operação real bloqueada.":
   "\nPonto 5/5 de pesquisa permanece aberto · SHADOW ONLY.");
}
async function loadAtomicRoundtripResearch({automatic=false}={}){
 const userId=state.session?.user?.id,target=atomicSelectedBuy();
 if(!userId||state.atomicBusy||state.atomicBuysUser!==userId||state.atomicWalletsUser!==userId||
    !target||!["A","B"].includes(target.category)||
    state.researchWallets.filter(w=>w.network==="solana"&&w.is_default===true).length!==1)return;
 if(automatic&&(document.body.dataset.pulseView!=="shadow"||state.atomicLoadedUser===userId))return;
 state.atomicLoadedUser=userId;state.atomicBusy=true;state.atomicRoundtrip=null;
 const request=++state.atomicRequest,wallet=target.wallet,mint=target.mint;
 renderAtomicRoundtrip();
 try{
  const {data,error}=await sb.functions.invoke("pulse-independent-quote",{body:{
   action:"preview_jupiter_v2_atomic_roundtrip",wallet,mint,stake_sol:0.01,research_only:true}});
  const selected=atomicSelectedBuy();
  if(request!==state.atomicRequest||state.session?.user?.id!==userId||
     selected?.wallet!==wallet||selected?.mint!==mint)return;
  state.atomicRoundtrip=error?{status:"ATOMIC_RESEARCH_SERVICE_UNAVAILABLE"}:
   data?.ok===true?data:{status:String(data?.status||"ATOMIC_RESEARCH_FAILED")};
 }catch{
  if(request===state.atomicRequest&&state.session?.user?.id===userId)
   state.atomicRoundtrip={status:"ATOMIC_RESEARCH_SERVICE_UNAVAILABLE"};
 }finally{
  if(request===state.atomicRequest){state.atomicBusy=false;renderAtomicRoundtrip();}
 }
}
// Independently observes past Solana SELL receipts from user's RLS events.
// This is not the Jupiter V2 SELL builder, and not a trading authorization.
function renderHistoricalSellEvidence(){
 const out=el("historicalSellResult"),btn=el("historicalSellRefreshBtn");
 if(!out)return;
 if(btn){btn.disabled=state.historicalSellBusy;btn.textContent=
  state.historicalSellBusy?"VERIFICANDO VENDAS ANTERIORES…":
   "REVER HISTÓRICO DE VENDAS";}
 if(state.historicalSellBusy){
  out.textContent="Consultando recibos antigos da blockchain. Sem assinar, enviar ou comprar.";
  return;
 }
 const d=state.historicalSellEvidence;
 if(!d){out.textContent="Abrindo Resultados, pesquisaremos vendas passadas com acesso RLS da sua conta. Não é necessário repetir o teste de compra.";return;}
 if(d.status!=="HISTORICAL_SELL_CHAIN_EVIDENCE_FOUND"&&
  d.status!=="HISTORICAL_SELL_EXECUTION_NOT_PROVEN"){
  out.textContent="PESQUISA HISTÓRICA INCOMPLETA · "+String(d.status||"INDETERMINADO")+
   ". Nenhuma execução futura foi aprovada.";
  return;
 }
 out.textContent="AUDITORIA INDEPENDENTE · SELL HISTÓRICO NA SOLANA"+
  "\nEventos SELL candidatos verificados: "+String(d.historical_sell_candidates_checked??0)+
  " · transações com redução do saldo de token comprovada: "+
  String(d.historical_successful_token_decreases??0)+"."+
  "\nTransações confirmadas com taxa de rede medida: "+
  String(d.historical_successful_txs_with_measured_fee??0)+
  " · intervalo das taxas históricas: "+
  String(d.measured_network_fee_min_lamports??"NÃO VERIFICADO")+" a "+
  String(d.measured_network_fee_max_lamports??"NÃO VERIFICADO")+" lamports."+
  "\nFonte: eventos pumpdev + getTransaction confirmado, sem expor assinaturas ou endereços."+
  "\nATENÇÃO: esses SELLs ocorreram em outras carteiras/rotas. NÃO são venda Jupiter V2 na carteira de laboratório; não provam custo de saída ou lucro futuro do MoedaVerde."+
  "\nEvidência histórica complementar · não comprova venda da carteira de laboratório · SHADOW ONLY.";
 const sell=d.sell_readiness;
 if(sell){
  const discovery=sell.inventory_discovery,preview=sell.sell_preview,
   native=discovery?.native_sol;
  out.textContent+="\n\nSAÍDA JUPITER V2 · CARTEIRA DE PESQUISA"+
   "\nDiagnóstico: "+String(sell.status||"NÃO VERIFICADO")+
   "\nSOL nativo na carteira: "+(native?.balance_proven===true?
    String(native.sol)+" SOL · slot "+String(native.slot):"NÃO VERIFICADO")+
   "\nPesquisa de inventário SPL + Token-2022: "+
   (discovery?.program_reads_complete?"duas leituras completas":"INCOMPLETA")+
   " · contas observadas: "+String(discovery?.accounts_observed??"DESCONHECIDO")+
   " · contas com saldo positivo: "+String(discovery?.positive_token_accounts??"DESCONHECIDO")+
   "\nTokens observados pesquisados: "+String(discovery?.observed_mints_checked??"DESCONHECIDO")+
   " · tokens elegíveis com inventário: "+String(discovery?.eligible_mints??"DESCONHECIDO")+
   "\nQuote: "+String(sell.quote_status||"NÃO SOLICITADA")+
   " · rota: "+String(sell.router||"NÃO VERIFICADA");
  out.textContent+="\nSOL disponível e saldo do token de venda são consultados separadamente. A cobertura dos custos desse SELL ainda não foi medida.";
  if(discovery?.status==="SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY")
   out.textContent+="\nBloqueio: nenhum token SPL/Token-2022 com saldo positivo foi encontrado para venda. O saldo de SOL é exibido acima.";
  if(preview)out.textContent+="\nMensagem SELL: "+(preview.message_built?"preparada sem assinatura":"NÃO MONTADA")+
   " · taxa RPC estimada: "+String(preview.rpc_fee_lamports??"NÃO MEDIDA")+" lamports"+
   "\nSimulação SELL: "+String(preview.simulation||"NÃO DISPONÍVEL")+
   " · custos completos: NÃO · fill: não verificado.";
  else out.textContent+="\nMensagem SELL: não montada · taxa específica: não medida · fill: não verificado.";
 }

}
async function loadHistoricalSellEvidence({force=false}={}){
 const userId=state.session?.user?.id;
 if(!userId||state.historicalSellBusy||
  (!force&&state.historicalSellLoadedUser===userId))return;
 state.historicalSellLoadedUser=userId;
 state.historicalSellBusy=true;
 state.historicalSellEvidence=null;
 renderHistoricalSellEvidence();
 try{
  const {data,error}=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"audit_historical_sells",research_only:true}});
  if(state.session?.user?.id!==userId)return;
  state.historicalSellEvidence=error?{status:"HISTORICAL_RPC_SERVICE_UNAVAILABLE"}:
   data?.ok===true?data:{status:String(data?.status||"HISTORICAL_RESEARCH_FAILED")};
  // Separate read-only inventory/SELL preflight, never reruns the BUY preview.
  if(!error&&data?.ok===true){
   const sell=await sb.functions.invoke("pulse-independent-quote",{
    body:{action:"audit_jupiter_v2_sell_readiness",research_only:true}})
    .catch(()=>({error:true,data:null}));
   if(state.session?.user?.id!==userId)return;
   state.historicalSellEvidence.sell_readiness=sell.error?
    {status:"SELL_READINESS_SERVICE_UNAVAILABLE"}:sell.data;
   if(!sell.error&&sell.data?.inventory_discovery?.eligible_mints>0){
    const preview=await sb.functions.invoke("pulse-independent-quote",{
     body:{action:"preview_jupiter_v2_sell_transaction",research_only:true}})
      .catch(()=>({error:true,data:null}));
    if(state.session?.user?.id!==userId)return;
    state.historicalSellEvidence.sell_readiness.sell_preview=preview.error?
     {status:"SELL_PREVIEW_SERVICE_UNAVAILABLE"}:preview.data;
   }

  }

 }catch{
  if(state.session?.user?.id===userId)
   state.historicalSellEvidence={status:"HISTORICAL_RPC_SERVICE_UNAVAILABLE"};
 }finally{
  state.historicalSellBusy=false;
  renderHistoricalSellEvidence();
 }
}
function renderVenue(){
 const out=el("observedVenueStatus"),button=el("observedVenueBtn"),
  sel=el("observedWalletBuySelect");if(!out||!button||!sel)return;
 const target=state.observedWalletBuys?.[Number(sel.value)];
 button.disabled=!!state.venueBusy||!target;
 button.textContent=state.venueBusy?"CONSULTANDO RPC…":"VERIFICAR PUMP.FUN / PUMPSWAP";
 const r=state.venueResult;
 if(state.venueBusy){out.textContent="Consultando contas on-chain sem enviar transações…";return;}
 if(!r){out.textContent="Selecione uma compra observada; só ela pode fornecer o pool da pesquisa.";return;}
 if(r.status!=="ONCHAIN_GROSS_MODEL_ONLY"){
  out.textContent="ROTA AINDA NÃO VALIDADA: "+String(r.status||"DADOS_INSUFICIENTES")+
   (r.http_status?" · HTTP "+r.http_status:"")+
   ". Nenhuma ordem enviada.";return;
 }
 const f=r.fee_stress;
 const formatLamports=v=>{
  try{
   const n=BigInt(String(v));
   const sign=n<0n?"-":"",abs=n<0n?-n:n;
   return sign+(abs/1000000000n)+"."+
    String(abs%1000000000n).padStart(9,"0")+" SOL";
  }catch{return "sem dado";}
 };
 const feeText=r.venue==="CURVE_SOL"&&
  f?.status==="DOCUMENTED_CURVE_FEE_STRESS_ONLY"?
  " CENÁRIO COM TAXA DOCUMENTADA 1,25% EM CADA PONTA: "+
  "compra estimada "+f.assumed_buy_tokens_raw+" unidades atômicas; "+
  "venda líquida hipotética "+formatLamports(f.assumed_sell_net_lamports)+
  "; diferença contra entrada "+formatLamports(f.assumed_roundtrip_difference_lamports)+
  ". CUSTOS REAIS, TAXAS DA CONTA E ARREDONDAMENTO DO SDK NÃO VERIFICADOS.":
  r.venue==="PUMPSWAP_SOL"?
  " TAXA DINÂMICA PUMPSWAP AINDA NÃO VERIFICADA ON-CHAIN; "+
  "não aplicar a taxa fixa da curva a esse pool.":
  " TAXA E SAÍDA AINDA SEM VALIDAÇÃO.";
 out.textContent="RESERVAS ON-CHAIN IDENTIFICADAS: "+r.venue+" · slot "+r.pool_slot+
  ". Entrada hipotética "+formatLamports(r.stake_lamports)+
  "; compra BRUTA SEM TAXAS "+r.gross_buy_token_raw+
  " unidades atômicas; venda BRUTA SEM TAXAS "+
  formatLamports(r.gross_sell_lamports)+
  ". Reserva de cotação efetiva (raw): "+r.effective_quote_reserves_raw+
  ". "+feeText+
  " NÃO É COTAÇÃO EXECUTÁVEL, FILL OU LUCRO COMPROVADO. LIVE BLOQUEADO.";
}
async function loadObservedVenue(){
 if(!state.session?.user?.id||state.venueBusy)return;
 const user=state.session.user.id;
 const t=state.observedWalletBuys?.[Number(el("observedWalletBuySelect")?.value)];
 const stake=Number(el("observedWalletBuyStake")?.value);
 if(!t||![0.01,0.05,0.1].includes(stake))return;
 state.venueBusy=true;state.venueResult=null;state.jupiterV2Quote=null;state.jupiterV2TxPreview=null;renderVenue();renderJupiterV2Quote();
 try{
  const x=await sb.functions.invoke("pulse-independent-quote",{
   body:{action:"probe_venue",mint:t.mint,wallet:t.wallet,stake_sol:stake}});
  if(state.session?.user?.id!==user)return;
  state.venueResult=x.error?{status:"RPC_SERVICE_UNAVAILABLE"}:
   x.data?.ok===true?x.data:{status:x.data?.status||"RPC_SERVICE_UNAVAILABLE"};
 }catch(_e){
  if(state.session?.user?.id===user)state.venueResult={status:"RPC_SERVICE_UNAVAILABLE"};
 }finally{state.venueBusy=false;renderVenue();}
}
function renderIndependentRouteReadiness(){
 const box=el("independentRouteReadiness"),button=el("independentRouteStatusBtn");
 if(!box||!button)return;
 button.disabled=!!state.independentRouteReadinessBusy;
 const r=state.independentRouteReadiness;
 if(state.independentRouteReadinessBusy){
  box.textContent="Consultando frescor dos dados e disponibilidade de configuração, sem fazer ordem…";return;
 }
 if(!r){box.textContent="Estado do preço ainda não consultado.";return;}
 const key=r.provider_configured?"chave Jupiter presente no servidor":"chave Jupiter ausente ou desconhecida";
 const age=Number.isFinite(r.source_age_ms)?
  "último evento há "+Math.round(r.source_age_ms/1000)+" s":"sem timestamp de evento verificável";
 const probe=String(r.provider_probe_status||"NOT_TESTED");
 if(probe==="CONTROL_ROUTE_VERIFIED"){
  box.textContent="JUPITER RESPONDEU à consulta de controle SOL/USDC (API V1 legada). "+
   "Evento Pulse: "+age+". Isso NÃO valida token, venda ou execução.";
 }else if(probe==="KEY_NOT_CONFIGURED"){
  box.textContent="JUPITER SEM CHAVE: configure JUPITER_API_KEY no Supabase. "+
   "Histórico: "+age+". Nenhuma ordem foi enviada.";
 }else if(probe==="UPSTREAM_HTTP_FAILURE"){
  box.textContent="JUPITER NÃO RESPONDEU: HTTP "+String(r.provider_http_status||"desconhecido")+
   " no teste de controle. Verifique a chave e o endpoint V1 legado.";
 }else if(probe!=="NOT_TESTED"){
  box.textContent="JUPITER TESTE: "+probe+". "+age+". Sem garantia de rota para memecoin.";
 }else if(r.status==="READY_TO_REQUEST_RESEARCH_QUOTES"){
  box.textContent="FEED RECENTE: "+age+" · "+key+
   ". Chave ainda não testada. Clique para testar a conexão.";
 }else{
  box.textContent="FEED HISTÓRICO: "+age+" · "+key+". "+
   "Não há sinal de entrada atual. A cotação independente pode ser consultada "+
   "apenas como pesquisa; clique para testar a Jupiter.";
 }
}
async function loadIndependentRouteReadiness({probe=false}={}){
 if(!state.session?.user?.id||state.independentRouteReadinessBusy)return;
 const owner=state.session.user.id;
 state.independentRouteReadinessBusy=true;renderIndependentRouteReadiness();
 try{
  const r=await sb.functions.invoke("pulse-independent-quote",{body:{action:probe?"probe_provider":"status"}});
  if(state.session?.user?.id!==owner)return;
  state.independentRouteReadiness=r.error||r.data?.ok!==true?
   {status:"READINESS_SOURCE_UNAVAILABLE",provider_configured:false}:
   r.data;
 }catch(_e){
  if(state.session?.user?.id===owner)
   state.independentRouteReadiness={status:"READINESS_SOURCE_UNAVAILABLE",provider_configured:false};
 }finally{state.independentRouteReadinessBusy=false;renderIndependentRouteReadiness();}
}
function renderIndependentRoute(){
 const p=el("independentRouteStatus"),button=el("independentRouteBtn"),
  mint=el("independentRouteMint"),body=el("independentRouteStressRows");
 if(!p||!button||!mint||!body)return;
 button.disabled=!!state.independentRouteBusy||!mint.value;
 button.textContent=state.independentRouteBusy?"CONSULTANDO TRÊS ROTAS…":"COTAR COMPRA + 2 VENDAS";
 const r=state.independentRoute;
 if(!r||r.status!=="THREE_SEQUENTIAL_INDICATIVE_QUOTES"){
  body.innerHTML="<tr><td colspan='5' class='empty'>Sem três cotações comparáveis. Nenhuma operação realizada.</td></tr>";
  if(state.independentRouteBusy){
   p.textContent="Consultando SOL → token, venda do token esperado e venda da quantidade mínima. Somente leitura.";
  }else if(!r){
   p.textContent="Selecione um token observado. A Jupiter precisa de uma chave API privada no Supabase.";
  }else if(r.status==="QUOTE_PROVIDER_NOT_CONFIGURED"){
   p.textContent="BLOQUEIO: JUPITER_API_KEY ainda não configurada no backend. Sem cotação inventada.";
  }else{
   p.textContent="Consulta indisponível ou não comparável: "+String(r.status||"FALHA")+
    (r.phase?" (etapa "+String(r.phase)+")":"")+". Sem sinal de compra.";
  }
  return;
 }
 p.textContent=(r.historical_source_only?
   "PESQUISA DE TOKEN ANTIGO — NÃO É SINAL DE COMPRA. ":"")+
  "Três cotações SEQUENCIAIS em "+r.quote_gap_ms+" ms (slots "+
  [r.buy_slot,r.sell_slot,r.sell_min_buy_slot].join("/")+
  "). Entrada: "+r.stake_sol+" SOL; tokens esperados: "+r.buy_tokens_raw+
  ", mínimo indicado: "+r.buy_min_tokens_raw+
  ". Venda da quantidade esperada: "+r.sell_sol+" SOL; recotação de venda da quantidade mínima: "+
  r.minimum_buy_requoted_sell_sol+" SOL. Nenhuma foi executada.";
 const stress=Array.isArray(r.stress_scenarios)?r.stress_scenarios:[];
 body.innerHTML=stress.map(function(x){
  const normal=Number(x.normal_after_cost_sol),minimum=Number(x.minimum_buy_after_cost_sol);
  const cls=v=>Number.isFinite(v)?(v>0?"decision-pass":"decision-skip"):"";
  const fmt=v=>Number.isFinite(Number(v))?esc(String(v))+" SOL":"—";
  return "<tr><td>"+fmt(x.additional_cost_sol)+"</td><td class='"+cls(normal)+"'>"+
   fmt(x.normal_after_cost_sol)+"</td><td class='"+cls(minimum)+"'>"+
   fmt(x.minimum_buy_after_cost_sol)+"</td><td class='"+cls(Number(x.two_leg_thresholds_after_cost_sol))+"'>"+
   fmt(x.two_leg_thresholds_after_cost_sol)+"</td><td>HIPÓTESE</td></tr>";
 }).join("")||"<tr><td colspan='5' class='empty'>Dados de stress indisponíveis.</td></tr>";
}
function populateIndependentMints(){
 const select=el("independentRouteMint");if(!select)return;
 const prev=select.value,seen=new Set();
 const rows=(state.pumpSwapQuoteLab?.samples||[])
  .filter(x=>x?.status==="OBSERVED_POOL_MODEL_ONLY"&&typeof x.mint==="string"&&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x.mint))
  .filter(x=>{if(seen.has(x.mint))return false;seen.add(x.mint);return true;});
 select.innerHTML=rows.length?rows.map(x=>"<option value='"+esc(x.mint)+"'>"+
   esc(short(x.mint,7))+" · "+esc(short(x.pool,5))+"</option>").join(""):
  "<option value=''>Atualize as reservas para selecionar um token</option>";
 if(seen.has(prev))select.value=prev;
 renderIndependentRoute();
}
async function loadIndependentRoute(){
 if(!state.session?.user?.id||state.independentRouteBusy)return;
 const owner=state.session.user.id;
 const mint=el("independentRouteMint")?.value,stake=Number(el("independentRouteStake")?.value);
 if(!mint||![0.01,0.05,0.1].includes(stake))return;
 state.independentRoute=null;state.independentRouteBusy=true;renderIndependentRoute();
 try{
  const r=await sb.functions.invoke("pulse-independent-quote",{body:{mint,stake_sol:stake}});
  if(state.session?.user?.id!==owner)return;
  if(r.data?.status&&r.data?.source_fresh===false){
   state.independentRouteReadiness=r.data;
   renderIndependentRouteReadiness();
  }
  state.independentRoute=r.error?{status:"QUOTE_SERVICE_UNAVAILABLE"}:
   (r.data?.ok===true?r.data:{status:r.data?.status||"QUOTE_SERVICE_UNAVAILABLE"});
 }catch(e){
  if(state.session?.user?.id===owner)state.independentRoute={status:"QUOTE_SERVICE_UNAVAILABLE"};
 }finally{state.independentRouteBusy=false;renderIndependentRoute();}
}
function renderPumpSwapQuoteLab(){
 const summary=el("pumpSwapQuoteSummary"),rows=el("pumpSwapQuoteRows"),
  note=el("pumpSwapQuoteNote"),button=el("pumpSwapQuoteBtn");
 if(!summary||!rows||!note||!button)return;
 button.disabled=!!state.pumpSwapQuoteBusy;
 button.textContent=state.pumpSwapQuoteBusy?"CONSULTANDO…":"ATUALIZAR RESERVAS OBSERVADAS";
 const x=state.pumpSwapQuoteLab;
 if(!x||x.status!=="RESEARCH_ONLY"){
  summary.textContent=state.pumpSwapQuoteBusy?"Consultando eventos autenticados…":
   x?.status==="DATA_UNAVAILABLE"?"Fonte incompleta ou indisponível. Sem cotação.":"Ainda não consultado.";
  rows.innerHTML="<tr><td colspan='6' class='empty'>Sem cotação PumpSwap verificada.</td></tr>";
  note.textContent="Somente observação: nenhum preço para execução de compra ou venda.";
  return;
 }
 summary.textContent=x.total+" eventos na consulta limitada · "+x.distinct_pools+" pools distintos · "+
  x.supported+" pool(s) com reservas consistentes · "+x.rejected+" recusados. Não é cobertura de todo o mercado.";
 rows.innerHTML=x.samples.map(function(p){
  if(p.status!=="OBSERVED_POOL_MODEL_ONLY")
   return "<tr><td class='mono'>"+esc(short(p.pool||"—",5))+"</td><td colspan='4'>Dados recusados: "+esc(p.reason)+"</td><td>—</td></tr>";
  const sample=stake=>{
   const s=p.scenarios.find(z=>z.stake_sol===stake);
   if(s?.status!=="OBSERVED_POOL_MATH_STRESS_ONLY")return "SEM LIQUIDEZ / DADO";
   const tokens=Number(s.tokens_ui);
   return Number.isFinite(tokens)?tokens.toLocaleString("pt-BR",{maximumFractionDigits:2})+" tokens · "+
    s.entry_cost_vs_spot_pct.toFixed(2)+"% custo/impacto*":"SEM COTAÇÃO";
  };
  return "<tr><td class='mono' title='"+esc(p.pool)+"'>"+esc(short(p.pool,5))+"</td><td>"+
   fmtTime(p.received_ts)+"</td><td>"+esc(p.effective_quote_reserves_sol)+" SOL</td><td>"+
   esc(sample(0.01))+"</td><td>"+esc(sample(0.05))+"</td><td>"+esc(sample(0.1))+"</td></tr>";
 }).join("");
 note.textContent="* Stress de taxa de compra 1,25% (HIPÓTESE), impacto na reserva observada após outro trade; "+
  "sem taxa efetiva do pool verificada, sem preço atualizado independente, sem cotação de venda, sem fill, "+
  "sem custo total ou lucro comprovado. Reserves virtuais negativas foram consideradas. "+
  "Razões de recusa: "+Object.entries(x.reasons).map(([k,v])=>k+"="+v).join(", ")+".";
}
async function loadPumpSwapQuoteLab(){
 if(!state.session?.user?.id||state.pumpSwapQuoteBusy)return;
 const owner=state.session.user.id;
 state.pumpSwapQuoteBusy=true;renderPumpSwapQuoteLab();
 try{
  const result=await sb.from("pulse_events")
   .select("mint,pool,received_ts,raw_metadata")
   .eq("provider","pumpdev")
   .filter("raw_metadata->>source","eq","pumpswap")
   .order("received_ts",{ascending:false})
   .limit(PUMPSWAP_QUOTE_SAMPLE_LIMIT);
  if(state.session?.user?.id!==owner)return;
  if(result.error||!Array.isArray(result.data))throw new Error("PUMPSWAP_SOURCE_QUERY_FAILED");
  state.pumpSwapQuoteLab=buildPumpSwapQuoteLab(result.data);
 }catch(e){
  if(state.session?.user?.id===owner){
   state.pumpSwapQuoteLab={status:"DATA_UNAVAILABLE"};
   console.error("Pulse PumpSwap quote research",e);
  }
 }finally{state.pumpSwapQuoteBusy=false;renderPumpSwapQuoteLab();populateIndependentMints();}
}

function renderShadowEdgeBudget(){
 const summary=el("shadowEdgeBudgetSummary"),rows=el("shadowEdgeBudgetRows"),
  caveat=el("shadowEdgeBudgetNote");
 if(!summary||!rows||!caveat)return;
 const budget=buildShadowEdgeBudget({
  trades:state.shadowTrades||[],
  complete:Array.isArray(state.shadowTrades)
 });
 if(budget.status!=="MODELED_ONLY"){
  summary.textContent="Dados insuficientes/incompletos: cenário econômico suspenso.";
  rows.innerHTML="<tr><td colspan='7' class='empty'>Sem amostra SHADOW íntegra para cálculo.</td></tr>";
  caveat.textContent="Nenhuma conclusão de rentabilidade sem histórico validado.";
  return;
 }
 const total=budget.groups[0];
 summary.textContent=total.trades+" trades SHADOW · "+total.wins+" positivos / "+total.losses+
  " negativos · "+total.entryUtcDays+" dias UTC · "+total.uniqueWallets+" wallet(s) · custos completos não verificados";
 rows.innerHTML=budget.groups.map(function(g){
  const maybe=g.breakEvenExtraCostPerTradeSol==null?
   "Sem margem positiva":fmtSol(g.breakEvenExtraCostPerTradeSol,6);
  const stress=extra=>g.stress.find(x=>x.extraCostSol===extra);
  return "<tr><td>"+esc(g.label)+"</td><td>"+g.trades+"</td><td>"+
   g.wins+" / "+g.losses+"</td><td>"+fmtSol(g.modeledNetSol,6)+"</td><td>"+
   esc(maybe)+"</td><td>"+fmtSol(stress(0.001).modeledNetAfterExtraSol,6)+
   "</td><td>"+fmtSol(stress(0.002).modeledNetAfterExtraSol,6)+"</td></tr>";
 }).join("");
 caveat.textContent=budget.caveat;
}
function renderShadow(){
  var rows=state.shadowTrades||[];
  renderShadowEdgeBudget();
  var open=rows.filter(function(x){return x.status==="OPEN";});
  var closed=rows.filter(function(x){return x.status==="CLOSED";});
  var net=closed.map(function(x){return Number(x.net_pnl_sol);}).filter(Number.isFinite);
  var wins=net.filter(function(x){return x>0;}).length;
  el("shadowOpenCount").textContent=open.length;
  el("shadowClosedCount").textContent=closed.length;
  el("shadowNetPnl").textContent=net.length?fmtSol(net.reduce(function(a,b){return a+b;},0),4):"—";
  el("shadowWinRate").textContent=net.length?(wins/net.length*100).toFixed(1)+"%":"—";
  var html=rows.slice(0,20).map(function(t){
    var pnl=Number(t.net_pnl_sol),pnlClass=Number.isFinite(pnl)?(pnl>0?"decision-pass":pnl<0?"side-sell":"muted"):"muted";
    var hold=t.hold_ms==null?"—":(Number(t.hold_ms)/1000).toFixed(1)+"s";
    return "<tr><td>"+fmtTime(t.entry_ts)+"</td><td class='mono' title='"+esc(t.wallet)+"'>"+esc(short(t.wallet,4))+"</td><td class='mono' title='"+esc(t.mint)+"'>"+esc(short(t.mint,4))+"</td><td>"+fmtSol(t.shadow_stake_sol,3)+"</td><td>"+fmtTiny(t.entry_simulated_price_sol)+"</td><td>"+Number(t.entry_price_impact_pct||0).toFixed(2)+"%</td><td>"+fmtSol(t.entry_protocol_fee_sol,5)+"</td><td class='"+(t.status==="OPEN"?"decision-pass":"muted")+"'>"+esc(t.status)+"</td><td>"+esc(t.exit_reason||"—")+"</td><td>"+hold+"</td><td class='"+pnlClass+"'>"+(t.net_pnl_sol==null?"—":fmtSol(t.net_pnl_sol,4))+"</td></tr>";
  }).join("");
  el("shadowRows").innerHTML=html||"<tr><td colspan='11' class='empty'>Ainda não existe entrada shadow.</td></tr>";
}

// Wallet discovery counts are observational, never proof of a copyable edge.
function renderWalletEvidence(){
  var summary=el("walletEvidenceSummary"), body=el("walletEvidenceRows");
  if(!summary || !body)return;
  if(state.shadowReportError){
    summary.textContent="Falha ao consultar relatório autenticado. Nenhuma wallet foi qualificada.";
    body.innerHTML="<tr><td colspan='7' class='empty'>Evidência indisponível.</td></tr>";
    return;
  }
  var r=state.shadowReport;
  if(!r || !Array.isArray(r.wallet_audit)){
    summary.textContent="Aguardando análise. Scanner mede atividade; somente operações SHADOW completas podem sustentar avaliação de cópia.";
    body.innerHTML="<tr><td colspan='7' class='empty'>Clique em Atualizar análise.</td></tr>";
    return;
  }
  var audits=r.wallet_audit;
  var discovery=audits.filter(function(w){return w.discovery!=null;}).length;
  var copy=audits.filter(function(w){return Number(w.closed_trades)>0;}).length;
  var allClosed=audits.reduce(function(sum,w){return sum+Number(w.closed_trades||0);},0);
  var catalogOk=r.wallet_audit_scope?.discovered_catalog_available===true;
  summary.textContent=audits.length+" wallet(s) no relatório · "+discovery+" do histórico de discovery · "+
    copy+" com saída SHADOW · "+allClosed+" trade(s) encerrado(s). "+
    (catalogOk?"Histórico de discovery disponível.":"Histórico de discovery indisponível: cobertura parcial. ")+
    "São necessários mais dados, latência e custos verificados; nenhuma wallet foi aprovada.";
  var html=audits.slice(0,20).map(function(w){
    var closed=Number(w.closed_trades||0);
    var pnl=w.modeled_pnl_sol==null?null:Number(w.modeled_pnl_sol);
    var pnlClass=pnl==null?"muted":pnl>0?"decision-pass":pnl<0?"side-sell":"muted";
    var samples=w.delayed_exit_revaluation||{};
    var sample250=Number(samples["250ms"]?.sample_count||0);
    var sample500=Number(samples["500ms"]?.sample_count||0);
    var status=w.evaluation_status==="DISCOVERY_ONLY"?"APENAS DISCOVERY":
      w.evaluation_status==="MANUAL_RESEARCH_REVIEW_ONLY"?"REVISÃO MANUAL":"EVIDÊNCIA INSUFICIENTE";
    var reasons=Array.isArray(w.evidence_gaps)?w.evidence_gaps.join(", "):"";
    var scans=w.discovery?.scan_count==null?"—":Number(w.discovery.scan_count);
    return "<tr><td class='mono' title='"+esc(w.wallet)+"'>"+esc(short(w.wallet,5))+
      "</td><td>"+scans+"</td><td>"+closed+"</td><td class='"+pnlClass+"'>"+
      (pnl===null||!Number.isFinite(pnl)?"—":fmtSol(pnl,6))+"</td><td>"+
      sample250+" / "+sample500+"</td><td>"+Number(w.costs_complete||0)+" / "+closed+
      "</td><td class='tip muted' data-tip='"+esc(reasons||"Avaliação humana exigida; SHADOW não é execução.")+
      "'>"+esc(status)+"</td></tr>";
  }).join("");
  body.innerHTML=html||"<tr><td colspan='7' class='empty'>Ainda sem wallets para avaliar.</td></tr>";
}

// Report is cold-path and refreshes on demand, never every 3s.
function renderExitV2Readiness(){
  var r=state.shadowReport?.exit_v2_readiness,
    status=el("exitV2AuditStatus"),v1=el("exitV1HistoryCount"),
    v2=el("exitV2ClosedCount"),verified=el("exitV2EvidenceCount"),
    note=el("exitV2AuditNote"),body=el("exitV2AuditRows"),
    footer=el("exitV2AuditFooter");
  if(!status||!v1||!v2||!verified||!note||!body||!footer)return;
  if(state.shadowReportError||r?.status!=="EXIT_V2_OBSERVATION_AUDIT_SHADOW_ONLY"){
    status.textContent=state.shadowReportError?"ERRO":"NÃO CONSULTADO";
    v1.textContent=v2.textContent=verified.textContent="—";
    note.textContent=state.shadowReportError?"Auditoria V2 indisponível.":"Atualize a análise autenticada para obter o estado do Exit Engine V2.";
    body.innerHTML="<tr><td colspan='3' class='empty'>Sem evidências do V2.</td></tr>";
    footer.textContent="Não usar ausência de dados como prova de operação segura.";
    return;
  }
  v1.textContent=Number(r.closed_v1||0);
  v2.textContent=Number(r.closed_v2||0);
  verified.textContent=Number(r.v2_with_observed_exit_reserves||0);
  status.textContent=r.closed_v2===0?"AGUARDANDO PRIMEIRA SAÍDA":
    r.v2_proven_in_production?"SAÍDAS OBSERVADAS · SHADOW":"EVIDÊNCIA INCOMPLETA";
  note.textContent="Histórico recente: "+Number(r.closed_total||0)+" fechados, "+
    Number(r.open_total||0)+" posições abertas. Versão V2 sem trades reais; "+
    "uma saída só conta como observada quando o banco possui a reserva do tick que a disparou.";
  var rows=[
    ["Fechamentos V2 com reserva observada",r.v2_with_observed_exit_reserves,
       "Ticks esparsos, não execução on-chain"],
    ["Fechamentos V2 com marcas registradas",r.v2_with_recorded_marks,
       "Indica rastreabilidade no modelo"],
    ["Saídas V2 com gap maior que 5s",r.v2_with_observed_gap_over_5s,
       "Pode ocultar gatilhos intermediários"],
    ["Time stops V2 observados depois de 20s",r.v2_time_stop_observed_late,
       "Não equivale a executar exatamente aos 20s"],
    ["Abertas sem marcação de preço",r.open_without_any_last_mark,
       "Não atribuir saída fictícia"],
    ["Trilhas de preço não truncadas (mín. 2 ticks)",r.nontruncated_tapes_with_multiple_ticks,
       "Histórico V1 + V2; não são todas completas"],
    ["Custos reais completos em saídas V2",r.v2_costs_complete,
       "Sem comprovação de rota executável"],
    ["Monitoramento contínuo 24/7","NÃO","Janelas supervisionadas"]
  ];
  body.innerHTML=rows.map(function(x){return "<tr><td>"+esc(x[0])+
    "</td><td>"+esc(String(x[1]))+"</td><td>"+esc(x[2])+"</td></tr>";}).join("");
  footer.textContent="Motor V2 experimental. Limites de stop/TP preservados; "+
    "números antigos V1 não foram reclassificados. Lucro real, fills e operação 24/7 "+
    "continuam NÃO comprovados. A Etapa 3 permanece em testes.";
}

function renderPhaseTwoEvidence(){
  var data=state.shadowReport?.phase_two_evidence;
  var note=el("phaseTwoEvidenceNote"),table=el("phaseTwoEvidenceRows"),
    verdict=el("phaseTwoEvidenceStatus"),footer=el("phaseTwoEvidenceFooter");
  if(!note||!table||!verdict||!footer)return;
  if(state.shadowReportError||data?.status!=="PHASE_2_INCOMPLETE"||!Array.isArray(data.criteria)){
    verdict.textContent=state.shadowReportError?"ERRO":"AGUARDANDO CONSULTA";
    note.textContent=state.shadowReportError?"Não foi possível validar os dados autenticados.":"Clique em ATUALIZAR ANÁLISE para conferir a evidência da Etapa 2.";
    table.innerHTML="<tr><td colspan='3' class='empty'>Sem auditoria carregada.</td></tr>";
    footer.textContent="Negociação real permanece desativada. Ausência de dados nunca equivale a aprovação.";
    return;
  }
  verdict.textContent="INCOMPLETA · SHADOW";
  var delays=data.delay_50ms||{};
  note.textContent="Base recente: "+Number(data.checked_closed||0)+" trades fechados; "+
    Number(data.checked_auditable||0)+" auditáveis. Alvo de 50 ms: "+
    Number(delays.observed_quotes||0)+" cotações; atraso observado mediano "+
    (delays.median_observed_ms==null?"—":fmtMs(delays.median_observed_ms))+
    ". Resultado com custo Local HIPOTÉTICO na mesma subamostra: "+
    (delays.local_assumed_pnl_sol==null?"desconhecido":fmtSol(delays.local_assumed_pnl_sol,6))+
    ". Nenhum número é lucro executável.";
  table.innerHTML=data.criteria.map(function(c){
    var ok=c.status==="TARGET_MET";
    return "<tr><td>"+esc(c.label)+"</td><td>"+Number(c.observed||0)+" / "+Number(c.target||0)+
      "</td><td class='"+(ok?"decision-pass":"side-sell")+"'>"+(ok?"Meta de coleta":"Ainda falta")+"</td></tr>";
  }).join("")||"<tr><td colspan='3' class='empty'>Sem critérios.</td></tr>";
  footer.textContent="Metas de quantidade propostas para PESQUISA, não provas estatísticas. "+
    "Faltam preços executáveis, confirmação, custos reais, diversidade de períodos/wallets e replay suficiente. "+
    "Mesmo quando todas as metas de coleta forem alcançadas, a execução real NÃO será aprovada automaticamente. "+
    "Bloqueios registrados: "+(Array.isArray(data.blockers)?data.blockers.length:0)+".";
}

function renderCapitalAudit(){
  var audit=state.shadowReport?.capital_audit;
  var note=el("capitalAuditNote"),table=el("capitalAuditRows"),footer=el("capitalAuditFooter"),paired=el("capitalPairedRows");
  if(!note||!table||!footer||!paired)return;
  if(state.shadowReportError||audit?.status!=="CAPITAL_CONSTRAINED_SHADOW_HISTORICAL"||
    !Array.isArray(audit.cases)){
    note.textContent=state.shadowReportError?"Falha ao carregar o relatório autenticado.":
      "Clique em ATUALIZAR ANÁLISE para consultar a simulação histórica de banca.";
    table.innerHTML="<tr><td colspan='6' class='empty'>Sem auditoria de capital disponível.</td></tr>";
    paired.innerHTML="<tr><td colspan='6' class='empty'>Sem amostra comparável disponível.</td></tr>";
    footer.textContent="Nenhuma carteira, depósito, saldo real ou ordem é acessada por este painel.";
    return;
  }
  note.textContent="Banca inicial 0,20 SOL; limite de perda acumulada 0,01 SOL; no máximo UMA posição SHADOW por vez. "+
    "Taxas Local e prioridade são supostas. Não usamos saldo real e não garantimos preço de execução.";
  var html=audit.cases.map(function(x){
    var end=Number(x.final_balance_sol);
    var delta=Number(x.modeled_net_pnl_sol);
    var skip=Number(x.skipped_due_to_overlap||0)+Number(x.skipped_due_to_insufficient_funds||0)+
      Number(x.skipped_after_loss_halt||0);
    var css=!Number.isFinite(delta)?"muted":delta>0?"decision-pass":delta<0?"side-sell":"muted";
    return "<tr><td>"+Number(x.initial_sol).toFixed(3)+" SOL</td>"+
      "<td>"+Number(x.stake_sol).toFixed(3)+" SOL</td>"+
      "<td>"+Number(x.accepted_trades||0)+"</td>"+
      "<td>"+skip+" + "+Number(x.excluded_missing_or_inconsistent_data||0)+" sem evidência</td>"+
      "<td class='"+css+"'>"+(Number.isFinite(end)?fmtSol(end,6):"—")+
      " ("+(Number.isFinite(delta)?fmtSol(delta,6):"—")+")</td>"+
      "<td>"+(x.halted_on_loss_limit?"SIM":"NÃO")+"</td></tr>";
  }).join("");
  table.innerHTML=html||"<tr><td colspan='6' class='empty'>Nenhuma posição válida.</td></tr>";
  var pairedData=Array.isArray(audit.paired_cases)?audit.paired_cases:[];
  paired.innerHTML=pairedData.map(function(x){
    var pnl=x.modeled_net_pnl_sol,css=pnl==null?"muted":
      Number(pnl)>0?"decision-pass":Number(pnl)<0?"side-sell":"muted";
    return "<tr><td>"+Number(x.stake_sol).toFixed(3)+" SOL</td>"+
      "<td>"+Number(x.target_delay_ms||0)+" ms</td>"+
      "<td>"+Number(audit.paired_trade_count||0)+"</td>"+
      "<td>"+Number(x.accepted_trades||0)+"</td>"+
      "<td class='"+css+"'>"+fmtSol(Number(x.final_balance_sol),6)+"</td>"+
      "<td class='"+css+"'>"+fmtSol(Number(pnl),6)+"</td></tr>";
  }).join("")||"<tr><td colspan='6' class='empty'>Ainda sem pares validados.</td></tr>";
  footer.textContent="* Operações sobrepostas, insuficiência de saldo, limite de perda e dados inválidos são contabilizados separadamente. "+
    "Saldo é HIPOTÉTICO: compra por reserva observada e venda no tick original, sem nova regra de saída, sem fill on-chain. "+
    "Tarifa Pump.fun da curva incluída; taxa Local/priority é cenário, outras despesas faltam. "+
    "O quadro pareado filtra as MESMAS operações cotáveis em 0 e 50 ms alvo; ausência de tick NÃO vira perda zero. "+
    "Preço atrasado usa observação pós-alvo e saída original: NÃO reexecuta gatilho de venda. "+
    "Uma memecoin pode perder toda a exposição e stop não garante preservação do saldo.";
}

function renderDelayedExitReplay(){
  var data=state.shadowReport?.delayed_exit_replay;
  var note=el("delayedExitReplayNote"),body=el("delayedExitReplayRows"),footer=el("delayedExitReplayFooter");
  if(!note||!body||!footer)return;
  if(state.shadowReportError||data?.status!=="SPARSE_TICK_RETRIGGER_RESEARCH_ONLY"||!Array.isArray(data.summary)){
    note.textContent=state.shadowReportError?"Falha ao consultar o relatório autenticado.":"Clique em ATUALIZAR ANÁLISE para consultar o replay com dados reais.";
    body.innerHTML="<tr><td colspan='7' class='empty'>"+(state.shadowReportError?"Sem relatório disponível.":"Ainda não consultado.")+"</td></tr>";
    var casesMissing=el("latencyCaseRows");
    if(casesMissing)casesMissing.innerHTML="<tr><td colspan='7' class='empty'>Sem auditoria V2 carregada.</td></tr>";
    footer.textContent="Replay somente com ticks observados: P/L ausente continua ausente.";
    return;
  }
  var noTape=Math.max(0,...data.summary.map(function(x){return Number(x.no_reserve_tape_count||0);}));
  note.textContent="Amostra recente de "+Number(data.summary[0]?.closed_scanned||0)+
    " trades encerrados. "+noTape+" ainda não têm a nova trilha de reservas. "+
    "Saída reexecutada exige um gatilho observado após a entrada atrasada; não substitui confirmação on-chain.";
  body.innerHTML=data.summary.map(function(x){
    var pnl=x.before_reference_modeled_pnl_sol;
    var css=pnl==null?"muted":Number(pnl)>0?"decision-pass":Number(pnl)<0?"side-sell":"muted";
    return "<tr><td>"+Number(x.target_delay_ms||0)+" ms</td>"+
      "<td>"+Number(x.observed_exit_count||0)+" / "+Number(x.closed_scanned||0)+"</td>"+
      "<td>"+Number(x.before_reference_close_count||0)+"</td>"+
      "<td>"+Number(x.at_or_after_reference_close_count||0)+"</td>"+
      "<td>"+Number(x.no_reserve_tape_count||0)+"</td>"+
      "<td>"+Number(x.censored_count||0)+
      (Number(x.other_excluded_count||0)>0?" · "+Number(x.other_excluded_count)+" excluído(s)":"")+"</td>"+
      "<td class='"+css+"'>"+(pnl==null?"—":fmtSol(pnl,6))+"</td></tr>";
  }).join("")||"<tr><td colspan='7' class='empty'>Sem operações.</td></tr>";
  var detailsBody=el("latencyCaseRows");
  if(detailsBody){
    var cases=Array.isArray(data.v2_case_studies)?data.v2_case_studies:[];
    var details=cases.flatMap(function(trade){
      return (Array.isArray(trade.scenarios)?trade.scenarios:[]).map(function(p){
        var entered=p.observed_entry_delay_ms,reference=p.reference_exit_delay_ms;
        var relation=p.entry_at_or_after_reference_exit===true?"NA/APÓS SAÍDA":
          p.entry_at_or_after_reference_exit===false?"ANTES DA SAÍDA":"SEM ENTRADA";
        var trigger=p.status==="TRIGGER_OBSERVED_SPARSE_TICK"?
          String(p.modeled_exit_reason||"GATILHO"):"INCONCLUSIVO";
        var pnl=p.modeled_pnl_sol;
        var css=pnl==null?"muted":Number(pnl)>0?"decision-pass":"side-sell";
        return "<tr><td class='mono'>"+esc(short(trade.trade_id,6))+"</td>"+
          "<td>"+Number(p.delay_ms||0)+" ms</td>"+
          "<td>"+(entered==null?"—":fmtMs(entered))+
          (p.observed_entry_overshoot_ms==null?"":" (+"+fmtMs(p.observed_entry_overshoot_ms)+")")+"</td>"+
          "<td>"+(reference==null?"—":fmtMs(reference))+"</td>"+
          "<td>"+relation+"</td><td>"+esc(trigger)+"</td>"+
          "<td class='"+css+"'>"+(pnl==null?"—":fmtSol(pnl,6))+"</td></tr>";
      });
    });
    detailsBody.innerHTML=details.join("")||
      "<tr><td colspan='7' class='empty'>Nenhum trade V2 com replay verificável nesta amostra.</td></tr>";
  }
  footer.textContent="* P/L comparável: apenas replays com entrada observada antes da saída da operação original. "+
    "O total de gatilhos também inclui contrafactuais que começaram na/após essa saída; não misturar os dois conjuntos. "+
    "Um alvo de 250 ms pode usar um tick realmente recebido aos 406 ms. "+
    "Censura e ausência de preço nunca contam como zero. Replay não mede preenchimento, preço de bloco, "+
    "custos de rede ou execução real; SHADOW ONLY.";
}

function renderStakeSensitivity(){
  var r=state.shadowReport?.stake_sensitivity;
  var body=el("stakeSensitivityRows"),note=el("stakeSensitivityNote"),footer=el("stakeSensitivityFooter");
  if(!body||!note||!footer)return;
  if(state.shadowReportError || !r || r.status!=="STAKE_SIZE_SENSITIVITY_SHADOW_ONLY" || !Array.isArray(r.rows)){
    body.innerHTML="<tr><td colspan='6' class='empty'>"+(state.shadowReportError?"Falha na análise autenticada.":"Clique em ATUALIZAR ANÁLISE.")+"</td></tr>";
    note.textContent="Aguardando reservas auditadas. Nenhum P/L foi estimado.";
    footer.textContent="A compra menor exige recalcular o impacto da curva. Taxas de confirmação, contas, data feeds e execução real não foram medidas.";
    return;
  }
  note.textContent=Number(r.usable_original_trades||0)+" trades originais validados. Reprecificação curva a curva, "+
    "sem assumir lucro proporcional ao valor investido. Cada linha representa somatório de operações, não saldo de uma carteira.";
  var html=(Array.isArray(r.stake_sizes_sol)?r.stake_sizes_sol:[]).map(function(stake){
    var immediate=r.rows.find(function(x){return x.stake_sol===stake&&x.target_delay_ms===0;});
    var delayed=r.rows.find(function(x){return x.stake_sol===stake&&x.target_delay_ms===50;});
    var ip=immediate?.route_scenarios?.find(function(x){return x.route_id==="LOCAL_PRIORITY_50K";});
    var dp=delayed?.route_scenarios?.find(function(x){return x.route_id==="LOCAL_PRIORITY_50K";});
    var style=function(v){return v==null?"muted":Number(v)>0?"decision-pass":Number(v)<0?"side-sell":"muted";};
    var p0=ip?.estimated_pnl_sol,p1=dp?.estimated_pnl_sol;
    return "<tr><td>"+Number(stake).toFixed(3)+" SOL</td>"+
      "<td>"+Number(immediate?.observed_count||0)+" / "+Number(immediate?.eligible_total||0)+"</td>"+
      "<td class='"+style(p0)+"'>"+(p0==null?"—":fmtSol(p0,6))+"</td>"+
      "<td>"+Number(delayed?.observed_count||0)+" / "+Number(delayed?.eligible_total||0)+"</td>"+
      "<td>"+(delayed?.median_actual_delay_ms==null?"—":fmtMs(delayed.median_actual_delay_ms))+"</td>"+
      "<td class='"+style(p1)+"'>"+(p1==null?"—":fmtSol(p1,6))+"</td></tr>";
  }).join("");
  body.innerHTML=html||"<tr><td colspan='6' class='empty'>Sem dados válidos para esta comparação.</td></tr>";
  footer.textContent="* Local inclui taxa de 0,5% por lado + rede base 0,000005 SOL por transação "+
    "+ prioridade HIPOTÉTICA 0,00005 SOL por lado; taxa Pump.fun da curva (1,25% por lado) já incluída. "+
    "O alvo de 50 ms usa o primeiro tick observado posterior: pode ocorrer bem depois. "+
    "Os gatilhos de saída originais NÃO foram reexecutados. Rent/contas, transações falhas, "+
    "stream/API, slippage de bloco e Jito ainda ausentes. "+
    "Não demonstra viabilidade de uma banca pequena nem reduz risco de perda total.";
}

function renderCostLedger(){
  var r=state.shadowReport?.cost_ledger,elStatus=el("costLedgerStatus"),
    note=el("costLedgerNote"),body=el("costLedgerRows"),
    footer=el("costLedgerFooter");
  if(!elStatus||!note||!body||!footer)return;
  if(state.shadowReportError||r?.status!=="PARTIAL_SHADOW_COST_LEDGER"){
    elStatus.textContent=state.shadowReportError?"ERRO":"NÃO CONSULTADO";
    note.textContent=state.shadowReportError?"Relatório autenticado indisponível.":"Atualize a análise para separar as taxas da curva registradas dos custos hipotéticos.";
    body.innerHTML="<tr><td colspan='3' class='empty'>Sem auditoria de custos.</td></tr>";
    footer.textContent="Não há comprovante de custos reais on-chain. SHADOW ONLY.";
    return;
  }
  elStatus.textContent="PARCIAL · "+Number(r.reconciled_curve_trades||0)+"/"+
    Number(r.closed_count||0)+" CONFERIDOS";
  var c=r.recorded_model||{},h=r.hypothetical_route||{};
  note.textContent="Reconciliação de campos da curva: "+
    Number(r.reconciled_curve_trades||0)+" válidos; "+
    Number(r.missing_component_trades||0)+" sem campos; "+
    Number(r.reconciliation_failed_trades||0)+" divergentes. "+
    "O resultado da curva foi registrado no SHADOW, não pago em blockchain.";
  var fmt=function(v){return v==null?"—":fmtSol(v,6);};
  var rows=[
    ["Taxa compra + venda curva (já incluídas)",fmt(c.curve_fee_total_sol),"Modelo registrado, NÃO execução"],
    ["P/L original na amostra reconciliada",fmt(c.original_partial_pnl_sol),"Modelo parcial, curva e impacto incluídos"],
    ["Taxa extra de provedor Local*",fmt(h.extra_provider_fee_sol),"Hipótese, NÃO medida"],
    ["Rede base + prioridade*",fmt(h.extra_network_priority_sol),"Hipótese, NÃO medida"],
    ["P/L após extras hipotéticos*",fmt(h.after_extra_cost_pnl_sol),"Cenário, NÃO preenchimento de ordem"],
    ["Slippage on-chain, falhas, rent, Jito e dados","DESCONHECIDO","Faltam observações reais"]
  ];
  body.innerHTML=rows.map(function(x){return "<tr><td>"+esc(x[0])+
    "</td><td>"+esc(x[1])+"</td><td>"+esc(x[2])+"</td></tr>";}).join("");
  footer.textContent="* Cenário apenas de pesquisa: provedor 0,5% compra/venda; "+
    "rede base 0,000005 SOL por lado e prioridade suposta 0,00005 SOL por lado. "+
    "Não descontar taxas da curva novamente: elas já estão no P/L inicial. "+
    "Sem execução real e sem custos completos.";
}

function renderEconomicAudit(){
  var r=state.shadowReport?.economic_audit||null;
  var failed=!!state.shadowReportError;
  var status=el("economicStatus"),rows=el("economicRows"),notes=el("economicNote"),
    foot=el("economicFooter"),base=el("economicBase"),route=el("economicRoute"),qualified=el("economicQualified");
  if(!status||!rows||!notes||!foot||!base||!route||!qualified)return;
  if(failed||!r||r.status!=="RESEARCH_SCENARIOS_NOT_EXECUTABLE_PNL"||!Array.isArray(r.scenario_delays)){
    status.textContent=failed?"ERRO":r?"RELATÓRIO INVÁLIDO":"NÃO CONSULTADO";
    qualified.textContent=base.textContent=route.textContent="—";
    notes.textContent=failed?"Auditoria indisponível: nenhum valor econômico exibido.":"Clique em ATUALIZAR ANÁLISE para carregar o relatório econômico autenticado.";
    rows.innerHTML="<tr><td colspan='6' class='empty'>Sem dados auditados.</td></tr>";
    foot.textContent="Taxas reais de execução, prioridade, Jito e confirmação on-chain ainda NÃO foram medidas. Nenhuma ordem real foi feita.";
    return;
  }
  status.textContent="PARCIAL · CUSTOS HIPOTÉTICOS";
  qualified.textContent=String(Number(r.eligible_closed_trades||0))+" trades";
  var immediate=r.scenario_delays.find(function(x){return x.target_delay_ms===0;})||null;
  var immediateRoute=immediate?.profiles?.find(function(x){return x.id==="LOCAL_PRIORITY_50K";});
  var immediatePnl=immediate?.delayed_same_exit_pnl_sol;
  var routePnl=immediateRoute?.estimated_pnl_sol;
  base.textContent=immediatePnl==null?"—":fmtSol(immediatePnl,6);
  route.textContent=routePnl==null?"—":fmtSol(routePnl,6);
  notes.textContent="Amostra: "+Number(r.eligible_closed_trades||0)+" trades de "+
    Number(r.eligible_wallets||0)+" wallet(s) e "+Number(r.eligible_mints||0)+
    " mint(s). Curva Pump.fun 1,25% por lado e impacto já descontados. Valores adicionais são ESTIMATIVAS de rota, não execuções.";
  var html=r.scenario_delays.map(function(x){
    var n=Number(x.observed_count||0),eligible=Number(x.eligible_total||0);
    var route=x.profiles?.find(function(p){return p.id==="LOCAL_PRIORITY_50K";});
    var a=x.comparable_original_pnl_sol,b=x.delayed_same_exit_pnl_sol,c=route?.estimated_pnl_sol;
    var css=function(v){return v==null?"muted":Number(v)>0?"decision-pass":Number(v)<0?"side-sell":"muted";};
    return "<tr><td>"+Number(x.target_delay_ms||0)+" ms</td>"+
      "<td>"+n+" / "+eligible+"</td>"+
      "<td>"+(x.median_observed_delay_ms==null?"—":fmtMs(x.median_observed_delay_ms))+"</td>"+
      "<td class='"+css(a)+"'>"+(a==null?"—":fmtSol(a,6))+"</td>"+
      "<td class='"+css(b)+"'>"+(b==null?"—":fmtSol(b,6))+"</td>"+
      "<td class='"+css(c)+"'>"+(c==null?"—":fmtSol(c,6))+"</td></tr>";
  }).join("");
  rows.innerHTML=html||"<tr><td colspan='6' class='empty'>Sem cotações.</td></tr>";
  foot.textContent="* PumpPortal Local 0,5% em cada lado + rede base 0,000005 SOL/lado + prioridade HIPOTÉTICA 0,00005 SOL/lado. NÃO é tarifa dinâmica medida. "+
    "O P/L inicial já incorpora Pump.fun 1,25% por lado, evitando dupla cobrança. "+
    "Cada atraso tem apenas os trades observados; preço depois do atraso pode ter ocorrido ainda mais tarde. "+
    "Saída permanece no tick original: não é replay do Exit Engine. Falhas, rent, Jito, slippage de confirmação e custo de dados não modelados. Sem ordens reais.";
}

function renderShadowLatency(){
  renderExitV2Readiness();
  renderPhaseTwoEvidence();
  renderWalletSamples();
  renderEconomicAudit();
  renderCostLedger();
  renderStakeSensitivity();
  renderDelayedExitReplay();
  renderCapitalAudit();
  renderWalletEvidence();
  var r=state.shadowReport, err=state.shadowReportError;
  el("shadowLatencyStatus").textContent=err?"ERRO":state.shadowReportLoading?"CONSULTANDO":!r?"NÃO CONSULTADO":Number(r.qualified_delay_points||0)>0?"PARCIAL · COM DADOS":"SEM AMOSTRA VÁLIDA";
  el("shadowLatencyTrades").textContent=r?Number(r.count||0):"—";
  el("shadowLatencySamples").textContent=r?Number(r.qualified_delay_points||0):"—";
  el("shadowLatencyWallets").textContent=r&&Array.isArray(r.wallets)?r.wallets.length:"—";
  if(err){
    el("shadowLatencyNote").textContent="Não foi possível consultar a função autenticada. Os números anteriores foram descartados. Tente novamente.";
    el("shadowLatencyRows").innerHTML="<tr><td colspan='4' class='empty'>Relatório indisponível; nenhum P/L foi estimado.</td></tr>";
    return;
  }
  if(!r){
    el("shadowLatencyNote").textContent="Aguardando consulta. Nenhum cenário pode ser validado sem reservas observadas e saída SHADOW registrada.";
    el("shadowLatencyRows").innerHTML="<tr><td colspan='4' class='empty'>Clique em Atualizar análise.</td></tr>";
    return;
  }
  var trades=Array.isArray(r.trades)?r.trades:[];
  var chosen=trades.find(function(t){return t.status==="CLOSED" && Number(t.valid_delay_points)>0;})||
    trades.find(function(t){return t.status==="CLOSED";});
  el("shadowLatencyNote").textContent=chosen?
    "Trade SHADOW "+short(chosen.trade_id,6)+" · wallet "+short(chosen.wallet,6)+" · custos "+String(chosen.cost_model_status||"DESCONHECIDOS")+
    " · saída reprecificada nas reservas do tick original (quando disponíveis). A regra de saída não é reexecutada; rede, prioridade e tips não medidos.":
    "Ainda não existe trade SHADOW encerrado com dados suficientes para calcular P/L por atraso.";
  if(!chosen||!Array.isArray(chosen.points)){
    el("shadowLatencyRows").innerHTML="<tr><td colspan='4' class='empty'>Sem trade encerrado utilizável.</td></tr>";
    return;
  }
  var html=chosen.points.map(function(p){
    var ok=p.status==="CURVE_EXIT_REPLAY_SCENARIO" && p.approximate_pnl_sol!=null && Number.isFinite(Number(p.approximate_pnl_sol));
    var amount=ok?Number(p.approximate_pnl_sol):null;
    var pct=ok&&p.approximate_pnl_pct!=null?Number(p.approximate_pnl_pct):null;
    var style=!ok?"muted":amount>0?"decision-pass":amount<0?"side-sell":"muted";
    return "<tr><td>"+Number(p.delay_ms||0)+" ms</td><td>"+(ok?"COTAÇÃO MODELADA":"SEM OBSERVAÇÃO")+
      "</td><td class='"+style+"'>"+(ok?fmtSol(amount,6):"—")+"</td><td class='"+style+"'>"+
      (pct!==null&&Number.isFinite(pct)?pct.toFixed(2)+"%":"—")+"</td></tr>";
  }).join("");
  el("shadowLatencyRows").innerHTML=html||"<tr><td colspan='4' class='empty'>Sem medições válidas.</td></tr>";
}
async function loadShadowReport(options={}){
  if(!state.session || state.shadowReportLoading) return;
  var userId=state.session.user.id;
  var button=el("shadowLatencyBtn");
  state.shadowReportLoading=true;state.shadowReportError=null;
  if(button){button.disabled=true;button.textContent="CONSULTANDO…";}
  renderShadowLatency();
  try{
    var result=await sb.functions.invoke("pulse-shadow-report",{
      body:options.includeWalletResearch===true?{include_wallet_research:true}:{}
    });
    if(result.error || !result.data || result.data.ok!==true)
      throw result.error||new Error("INVALID_SHADOW_REPORT");
    if(state.session?.user?.id!==userId)return; // Do not mix sessions.
    state.shadowReport=result.data;state.shadowReportError=null;
    if(options.includeWalletResearch===true){
      state.walletFollowthrough=result.data.wallet_followthrough||{status:"RESEARCH_REPORT_MISSING"};
      state.walletFollowthroughError=null;
    }
    // On initial page load the campaign counters were never synchronized:
    // all of 31 CLOSED appeared in the positions table, while the campaign
    // wrongly showed "-- / 30" and its old button until the user clicked START.
    try{
      await applyCampaignProgressFromReport(result.data,userId);
    }catch(progressErr){
      if(state.session?.user?.id===userId){
        state.campaign.error="Histórico de campanha indisponível: "+String(progressErr?.message||progressErr).slice(0,160);
        renderShadowCampaign();
      }
    }
  }catch(e){
    if(state.session?.user?.id!==userId)return;
    console.error("pulse shadow latency report",e);
    state.shadowReport=null;state.shadowReportError=String(e&&e.message||"RELATORIO_INDISPONIVEL");
    state.campaign.error="Falha no relatório SHADOW: "+state.shadowReportError.slice(0,150);
    if(options.includeWalletResearch===true)state.walletFollowthroughError=state.shadowReportError;
    renderShadowCampaign();
  }finally{
    state.shadowReportLoading=false;
    if(button){button.disabled=false;button.textContent="ATUALIZAR ANÁLISE";}
    renderShadowLatency();
    renderWalletFollowthrough();
  }
}

function renderFeed(){
  var eventMap=new Map(state.events.map(function(e){return [e.signature,e];}));
  var html=state.signals.slice(0,16).map(function(s){var e=eventMap.get(s.signature),pass=s.decision==="PASS";return "<tr><td>"+fmtTime(s.decision_ts)+"</td><td class='mono' title='"+esc(s.wallet)+"'>"+esc(short(s.wallet,4))+"</td><td class='mono' title='"+esc(s.mint)+"'>"+esc(short(s.mint,4))+"</td><td class='"+(pass?"decision-pass":"decision-skip")+"'>"+esc(s.decision)+(s.skip_reason?" · "+esc(s.skip_reason):"")+"</td><td>"+fmtMs(s.received_to_decision_ms)+(e&&e.source_to_received_ms!=null?" <span class='muted'>/ src "+fmtMs(e.source_to_received_ms)+"</span>":"")+"</td></tr>";}).join("");
  el("feedRows").innerHTML=html||"<tr><td colspan='5' class='empty'>Ainda sem eventos do Pulse.</td></tr>";
}
function renderAudit(){
  var sigMap=new Map(state.signals.map(function(s){return [s.signature,s];}));
  var html=state.events.map(function(e){var s=sigMap.get(e.signature);return "<tr><td>"+fmtTime(e.received_ts)+"</td><td>"+esc(String(e.provider||"—").toUpperCase())+"</td><td class='"+(e.side==="BUY"?"side-buy":"side-sell")+"'>"+esc(e.side)+"</td><td class='mono' title='"+esc(e.wallet)+"'>"+esc(short(e.wallet,4))+"</td><td class='mono' title='"+esc(e.mint)+"'>"+esc(short(e.mint,4))+"</td><td>"+esc(e.pool||"—")+"</td><td>"+fmtMs(e.source_to_received_ms)+"</td><td class='"+(s&&s.decision==="PASS"?"decision-pass":"decision-skip")+"'>"+(s?esc(s.decision+(s.skip_reason?" · "+s.skip_reason:"")):"—")+"</td></tr>";}).join("");
  el("auditRows").innerHTML=html||"<tr><td colspan='8' class='empty'>Aguardando eventos.</td></tr>";
}
function renderWalletSamples(){
 var a=state.shadowReport?.wallet_samples,
 quality=state.shadowReport?.signal_source_quality,
 qualityEl=el("sampleQualityNote"),
 w=el("sampleWindows"),b=el("sampleBBuys"),s=el("sampleScanner"),
 note=el("sampleNote"),rows=el("sampleRows"),c=el("sampleCandidates");
 if(!w||!b||!s||!note||!rows||!c)return;
 if(state.shadowReportError||a?.status!=="SHADOW_SAMPLED_WALLET_ACTIVITY"){
   w.textContent=b.textContent=s.textContent="—";
   note.textContent=a?.status==="DATA_UNAVAILABLE"?
     "Falha ao consultar uma fonte. Não é possível afirmar que não houve atividade.":
     "Para descobrir candidatas, clique em ABRIR SCANNER 1 · DESCOBERTA e depois em SCANNER 1 · DESCOBRIR WALLETS · 30S. A atualização do relatório fica na seção Shadow.";
   rows.innerHTML="<tr><td colspan='5' class='empty'>Sem evidência suficiente.</td></tr>";
   c.textContent="Nenhuma wallet foi promovida; sem dados suficientes não há qualificação.";
   if(qualityEl)qualityEl.textContent="Fonte dos sinais: evidência incompleta, sem autorização para promoção ou execução.";
   return;
 }
 w.textContent=Number(a.windows||0)+" / 6";
 b.textContent=String(Number(a.b_buys||0));
 s.textContent=a.scanner_age_hours==null?"SEM SCANS":
   Math.round(a.scanner_age_hours)+"h atrás"+(a.scanner_stale?" · ANTIGO":"");
 note.textContent=Number(a.b_buys||0)===0?
   "Nenhum BUY B visto nas últimas janelas observadas. Isso NÃO prova que a wallet ficou inativa fora das janelas.":
   "Houve BUY de categoria B na amostra. Consulte também PASS, cotação e saídas V2.";
 if(qualityEl){
   if(quality?.status==="OBSERVATION_ONLY_NOT_VALIDATED"){
     qualityEl.textContent="Diagnóstico de origem: "+Number(quality.b_buy_events||0)+" BUYs B, "+
      Number(quality.c_buy_events||0)+" BUYs C (somente observação), "+
      Number(quality.pass_signals||0)+" PASS e "+
      Number(quality.quoted_entries||0)+" cotações SHADOW nas últimas janelas. "+
      "Lacunas: "+(quality.blockers||[]).join(", ")+
      ". Atividade não comprova edge, execução ou lucratividade.";
   }else qualityEl.textContent="Qualidade da origem inconclusiva: faltam janelas ou eventos verificáveis.";
 }
 var labels={NOT_SAMPLED:"Fora da amostra",BUY_SEEN:"BUY observado",
   SELL_ONLY:"Somente SELL",NO_EVENTS_SEEN:"Nenhum evento"};
 rows.innerHTML=(a.wallets||[]).map(function(x){
   return "<tr><td class='mono' title='"+esc(x.address)+"'>"+esc(short(x.address,6))+
     "</td><td>"+esc(x.category)+"</td><td>"+
     Number(x.selected_windows||0)+" / "+Number(a.windows||0)+
     "</td><td>"+Number(x.buy_events||0)+" / "+Number(x.sell_events||0)+
     "</td><td>"+esc(labels[x.label]||"Sem dados")+"</td></tr>";
 }).join("")||"<tr><td colspan='5' class='empty'>Nenhuma wallet B/C habilitada.</td></tr>";
 var manual=(a.suggestions||[]).filter(function(x){return !x.registered&&x.evidence_status==="REVIEW_ONLY";});
 c.textContent=(a.scanner_stale?"Scanner desatualizado; descubra novas candidatas. ":
    "Scanner recente. ")+
   "Candidatas no relatório: "+Number(a.discovery_rows||0)+
   "; possíveis para TRIAGEM MANUAL: "+manual.length+
   ". Recorrência não é rentabilidade e não autoriza promoção automática para B.";
}
function renderWallets(){
  var html=state.wallets.map(function(w){var info=categoryInfo[w.category]||"";return "<tr><td><b>"+esc(w.alias||"Sem nome")+"</b></td><td class='mono' title='"+esc(w.address)+"'>"+esc(short(w.address,7))+"</td><td><span class='category-badge category-"+esc(w.category)+" tip' data-tip='"+esc(info)+"'>"+esc(w.category)+"</span></td><td><span class='tip' data-tip='Limite apenas configurado. O benchmark SHADOW atual não consegue impor esse prazo porque os eventos recentes não trazem timestamp confiável da origem. Não é garantia de cópia ou execução.'>"+Math.round(Number(w.max_copy_latency_ms)||0)+" ms</span></td><td class='"+(w.enabled?"decision-pass":"muted")+"'>"+(w.enabled?"MONITORADA":"PAUSADA")+"</td></tr>";}).join("");
  el("walletRows").innerHTML=html||"<tr><td colspan='5' class='empty'>Nenhuma wallet cadastrada.</td></tr>";
}
boot().catch(function(e){console.error(e);showAuth();});


// A user-triggered, bounded sequence of existing SHADOW Edge Function windows.
// It does not create synthetic events or run in the background.
function renderShadowCampaign(){
  var b=state.campaign,p=b.progress,replay=Boolean(b.replayMode||p?.targetReached);
  el("campaignClosed").textContent=p?String(p.closedTotal):"—";
  el("campaignQualified").textContent=p?String(p.qualifiedCount)+" / 30":"— / 30";
  el("campaignOpen").textContent=p?String(p.openTotal):"—";
  el("campaignWindows").textContent=String(b.windows)+" / "+SHADOW_CAMPAIGN_MAX_WINDOWS;
  var title=el("campaignTitle"),description=el("campaignIntro");
  if(title)title.textContent=replay?"Novos testes: coletar trilhas para o replay":
    "Coleta supervisionada de operações SHADOW";
  if(description)description.textContent=replay?
    "Já alcançamos a meta histórica de 30 operações. Este novo lote de até 6 janelas de 30 segundos registra reservas e ajuda a testar saídas após entradas atrasadas. Mantenha a aba aberta e visível. SHADOW ONLY.":
    "Lote de até 6 janelas de 30 segundos para observar operações SHADOW. O progresso será sincronizado automaticamente; meta de 30 é apenas a primeira amostra, não lucro comprovado.";
  el("campaignStatus").textContent=b.error?"Erro: "+b.error:b.status;
  el("campaignDiagnostics").textContent="Neste lote: "+b.passes+" PASS · "+
    b.entries+" entradas cotadas · "+b.missingQuotes+" PASS sem cotação · "+
    b.missingStreams+" tokens sem stream · "+b.exits+" saídas reportadas. "+
    "Os resultados são simulados e custos permanecem parciais.";
  el("campaignStartBtn").disabled=Boolean(b.running||state.probeBusy);
  el("campaignStartBtn").textContent=replay?
    "INICIAR LOTE DE REPLAY SHADOW":"INICIAR LOTE SHADOW";
  el("campaignStopBtn").disabled=!b.running||b.stopRequested;
  for(var key of ["benchmarkFeedsBtn","scanWalletsBtn","exitWindowBtn","targetObserveBtn","targetSeriesBtn","prospectiveTapeBtn"]){
    var btn=el(key);
    if(btn)btn.disabled=Boolean(b.running||state.probeBusy);
  }
}

async function applyCampaignProgressFromReport(report,userId){
  if(!report||report.ok!==true||!Array.isArray(report.trades))
    throw new Error("RELATÓRIO AUTENTICADO INVÁLIDO");
  var counts=await Promise.all([
    sb.from("pulse_shadow_trades").select("id",{count:"exact",head:true}).eq("status","CLOSED"),
    sb.from("pulse_shadow_trades").select("id",{count:"exact",head:true}).eq("status","OPEN")
  ]);
  if(counts.some(x=>x.error))throw new Error("NÃO FOI POSSÍVEL CONTAR TRADES");
  if(state.session?.user?.id!==userId)throw new Error("SESSÃO ALTERADA");
  var progress=summarizeShadowCampaign(report,Number(counts[0].count||0),Number(counts[1].count||0));
  state.campaign.progress=progress;
  if(!state.campaign.running){
    state.campaign.replayMode=progress.targetReached;
    state.campaign.error=null;
    state.campaign.status=progress.targetReached?
      "30/30 já concluídos. Você pode iniciar um NOVO lote SHADOW para coletar trilhas de preço; depois consulte a auditoria da Etapa 2.":
      "Amostra sincronizada. Faltam "+progress.remaining+" operações auditáveis para a meta inicial de 30.";
  }
  renderShadowCampaign();
  return progress;
}

async function readShadowCampaignProgress(){
  if(!state.session)throw new Error("Entre no Pulse com sua sessão para validar o banco.");
  const userId=state.session.user.id;
  const result=await sb.functions.invoke("pulse-shadow-report",{body:{}});
  if(result.error||!result.data||result.data.ok!==true)
    throw new Error("Relatório autenticado indisponível; a amostra não pode ser validada.");
  if(state.session?.user?.id!==userId)throw new Error("SESSÃO ALTERADA");
  const progress=await applyCampaignProgressFromReport(result.data,userId);
  state.shadowReport=result.data;state.shadowReportError=null;
  renderShadowLatency();
  return progress;
}

async function startShadowCampaign(){
  var b=state.campaign;
  if(b.running)return;
  if(state.probeBusy)return pulseToast("Uma observação está em andamento.");
  if(!state.session?.user?.id){pulseToast("Faça login no Pulse antes de coletar.");return;}
  if(document.visibilityState!=="visible"){
    pulseToast("Mantenha o Pulse aberto e visível para iniciar a coleta.");return;
  }
  var userId=state.session.user.id;
  Object.assign(b,{running:true,stopRequested:false,windows:0,passes:0,entries:0,
    missingQuotes:0,missingStreams:0,exits:0,status:"Validando sessão e quantidade de wallets B...",error:null});
  renderShadowCampaign();
  try{
    const eligible=await sb.from("pulse_wallets").select("address",{count:"exact",head:true})
      .eq("enabled",true).eq("category","B");
    if(eligible.error)throw new Error("Não foi possível verificar as wallets B.");
    if(Number(eligible.count||0)<1)throw new Error("Nenhuma wallet B habilitada. Primeiro qualifique candidatas; o lote não promove wallets automaticamente.");
    var progress=await readShadowCampaignProgress();
    b.replayMode=progress.targetReached;
    if(b.replayMode){b.status="Meta histórica de 30 atingida. Este lote coletará NOVAS trilhas para auditar saídas após atraso, sem operar de verdade.";renderShadowCampaign();}
    while(true){
      const gate=shouldContinueShadowCampaign({
        windowsCompleted:b.windows,stopRequested:b.stopRequested,
        pageVisible:document.visibilityState==="visible",
        sameUser:state.session?.user?.id===userId,
        qualifiedCount:progress.qualifiedCount,
        stopOnTarget:!b.replayMode
      });
      if(!gate.continue){
        const labels={
          STOP_REQUESTED:"Lote interrompido por solicitação. Confira se há SHADOW abertos.",
          PAGE_NOT_VISIBLE:"Lote pausado: a aba deixou de ficar visível. Reinicie quando voltar.",
          AUTH_SESSION_CHANGED:"Lote interrompido: sessão alterada.",
          TARGET_REACHED:"Meta preliminar de 30 amostras auditáveis atingida. Ainda não comprova lucratividade.",
          BATCH_LIMIT_REACHED:b.replayMode?"Lote de replay encerrado: atualize a análise de saída atrasada.":"Lote de seis janelas encerrado. Confira os novos trades e inicie outro lote quando desejar."
        };
        b.status=labels[gate.reason]||"Lote encerrado: "+gate.reason;
        break;
      }
      b.status="Janela "+(b.windows+1)+"/"+SHADOW_CAMPAIGN_MAX_WINDOWS+
        ": observando compras das wallets B/C e registrando reservas (SHADOW, sem ordens)...";
      renderShadowCampaign();
      const run=await sb.functions.invoke("pulse-benchmark-feeds",{body:{duration_ms:30000}});
      if(run.error||!run.data||run.data.ok!==true)
        throw new Error("Benchmark falhou: "+String(run.data?.error||run.error?.message||"FEED_UNAVAILABLE"));
      if(state.session?.user?.id!==userId)
        throw new Error("Sessão mudou durante a janela; os resultados não serão misturados.");
      const result=run.data;
      b.windows++;
      b.passes+=Number(result.shadow_quote_quality?.pass_signals||0);
      b.entries+=Number(result.shadow_entries_created||0);
      b.missingQuotes+=Number(result.shadow_quote_quality?.missing_quote||0);
      b.missingStreams+=Number(result.shadow_quote_quality?.missing_token_stream_count||0);
      // Read persisted DB state, not only the Edge Function's response counters.
      const openCheck=await sb.from("pulse_shadow_trades").select("id",{count:"exact",head:true}).eq("status","OPEN");
      if(openCheck.error)throw new Error("Impossível verificar as posições SHADOW abertas.");
      if(Number(openCheck.count||0)>0 && !b.stopRequested &&
         document.visibilityState==="visible" && state.session?.user?.id===userId){
        b.status="Janela "+b.windows+": acompanhando posições SHADOW abertas no Exit Engine...";
        renderShadowCampaign();
        const exit=await sb.functions.invoke("pulse-exit-window",{body:{duration_ms:30000}});
        if(exit.error||!exit.data||exit.data.ok!==true)
          throw new Error("Exit Engine falhou: "+String(exit.data?.error||exit.error?.message||"EXIT_UNAVAILABLE"));
        b.exits+=Number(exit.data.closed_count??exit.data.closed??0);
      }
      if(state.session?.user?.id!==userId)
        throw new Error("Sessão alterada; interrompendo a validação das amostras.");
      progress=await readShadowCampaignProgress();
      await refresh();
      b.status="Janela "+b.windows+" concluída: "+progress.qualifiedCount+
        "/30 amostras recentes auditáveis; "+progress.openTotal+" posição(ões) ainda abertas. "+
        (b.replayMode?"Acesse o relatório de replay para verificar as novas trilhas.":"");
      renderShadowCampaign();
    }
  }catch(e){
    b.error=String(e?.message||"Erro desconhecido").slice(0,220);
    b.status="Lote interrompido sem inventar novas operações.";
    console.error("Pulse SHADOW batch",e);
    pulseToast("Coleta interrompida: consulte o motivo na seção SHADOW.");
  }finally{
    b.running=false;
    renderShadowCampaign();
    await refresh();
  }
}

async function benchmarkFeeds(){
  if(state.probeBusy)return pulseToast("Outra observação está em andamento.");
  if(state.campaign.running)return pulseToast("Há um lote SHADOW em execução. Aguarde ou solicite a parada.");
  var btn=el("benchmarkFeedsBtn");
  state.probeBusy="benchmark";btn.disabled=true; btn.textContent="FEED B/C · OBSERVANDO 30S…";
  try{
    var r=await sb.functions.invoke("pulse-benchmark-feeds",{body:{duration_ms:30000}});
    if(r.error) throw r.error;
    var data=r.data||{},events=data.events||{};
    if(!data.ok) throw new Error("PumpDev indisponível para SHADOW.");
    var prepared=Number(data.shadow_entries_created||0),closed=Number(data.shadow_closed_in_window||0);
    if(closed>0) pulseToast("Pulse SHADOW: "+closed+" saída(s) simulada(s) na mesma janela, "+prepared+" entrada(s) preparada(s). Nenhuma ordem real.");
    else if(prepared>0) pulseToast("Pulse SHADOW: "+prepared+" entrada(s) preparada(s); "+Number(data.shadow_marks_in_window||0)+" marcação(ões). Saída pode depender de outra janela.");
    else if(Number(data.shadow_quote_quality?.missing_quote||0)>0) pulseToast("Atenção: "+Number(data.shadow_quote_quality.missing_quote)+" sinal(is) PASS não tiveram cotação SHADOW válida. Consulte a auditoria do feed; nenhuma entrada foi inventada.");
    else if(Number(events.total||0)===0) pulseToast("Observação concluída: nenhum trade recebido das wallets monitoradas nesta janela.");
    else pulseToast("Observação concluída: "+Number(events.total||0)+" evento(s). Sem nova entrada SHADOW válida.");
    await refresh(true);
    await loadShadowReport();
  }catch(e){
    console.error("pulse feed benchmark",e);
    pulseToast("Benchmark com erro. O último resultado válido foi mantido.");
  }finally{
    state.probeBusy=null;btn.disabled=false; btn.textContent="FEED B/C · OBSERVAR 30S";
  }
}


// Foreground campaign only. Each confirmed window is written by the existing
// Edge Function; reloads can reconstruct evidence from pulse_feed_benchmarks.
async function startTargetedSeries(){
 var series=state.targetedSeries;
 if(series.running||state.campaign.running||state.probeBusy)
  return pulseToast("Conclua a coleta em andamento antes de acompanhar o Top 2.");
 if(!state.session?.user?.id)return pulseToast("Entre no Pulse antes de iniciar o acompanhamento.");
 if(document.visibilityState!=="visible")
  return pulseToast("Mantenha a aba aberta e visível para acompanhar o Top 2.");
 const scanId=state.scan?.id,userId=state.session.user.id;
 if(!isCurrentTargetedScan(state.scan,scanId))
  return pulseToast("O último scanner expirou ou não concluiu. Use SCANNER 1 · DESCOBRIR WALLETS · 30S.");
 Object.assign(series,{running:true,stopRequested:false,windows:0,status:"Validando o scanner do Top 2..."});
 state.probeBusy="target_series";
 renderTargetedSeries();
 try{
  let pinnedAddresses=null;
  for(let i=0;i<TARGETED_SERIES_WINDOWS;i++){
   if(i>0){
    series.status="Pausa supervisionada de 30s antes da janela "+(i+1)+"/"+TARGETED_SERIES_WINDOWS+".";
    renderTargetedSeries();
    // Check visibility, user and stop requests DURING the interval, not after.
    for(let elapsed=0;elapsed<TARGETED_SERIES_GAP_MS;elapsed+=1000){
     const gate=canContinueTargetedSeries({windows:series.windows,
      stopRequested:series.stopRequested,pageVisible:document.visibilityState==="visible",
      sameUser:state.session?.user?.id===userId,
      scanValid:isCurrentTargetedScan(state.scan,scanId)});
     if(!gate.continue)break;
     await new Promise(resolve=>setTimeout(resolve,Math.min(1000,TARGETED_SERIES_GAP_MS-elapsed)));
    }
   }
   const gate=canContinueTargetedSeries({windows:series.windows,
    stopRequested:series.stopRequested,pageVisible:document.visibilityState==="visible",
    sameUser:state.session?.user?.id===userId,
    scanValid:isCurrentTargetedScan(state.scan,scanId)});
   if(!gate.continue){
    const reason={STOP_REQUESTED:"Parada solicitada pelo usuário.",
     PAGE_NOT_VISIBLE:"A aba deixou de ficar visível.",
     SESSION_CHANGED:"Sessão alterada.",
     SCAN_EXPIRED_OR_CHANGED:"Scanner expirou ou mudou.",
     SERIES_LIMIT_REACHED:"As três janelas foram concluídas."};
    series.status=(reason[gate.reason]||gate.reason)+" Histórico gravado até aqui: "+
      series.windows+" janela(s).";
    break;
   }
   series.status="Janela "+(i+1)+"/"+TARGETED_SERIES_WINDOWS+
     ": observando as mesmas duas carteiras C por 30 segundos (SHADOW ONLY).";
   renderTargetedSeries();
   const result=await sb.functions.invoke("pulse-benchmark-feeds",{
    body:{duration_ms:TARGETED_SERIES_WINDOW_MS,mode:"candidate_observation",expected_scan_id:scanId}
   });
   if(result.error||!result.data||result.data.ok!==true)
    throw new Error("Falha na janela "+(i+1)+": "+
      String(result.data?.error||result.error?.message||"FEED_UNAVAILABLE"));
   const d=result.data,obs=d.targeted_observation;
   if(state.session?.user?.id!==userId)
    throw new Error("A sessão mudou, interrompendo o acompanhamento.");
   if(d.observation_mode!=="CANDIDATE_OBSERVE_ONLY"||
      obs?.scan_id!==scanId||obs?.count!==2||!Array.isArray(obs?.observations)||
      obs.observations.length!==2||obs.observations.some(x=>x.category!=="C"||
        x.automatically_promoted!==false)||
      d.shadow_entries_created!==0||d.shadow_quote_quality?.pass_signals!==0||
      d.event_persistence?.capture_closed_before_persist!==true||
      d.event_persistence?.missing_event_count!==0)
    throw new Error("Amostra ou proteção SHADOW não validada; lote interrompido.");
   const addresses=obs.observations.map(x=>x.address).sort();
   if(pinnedAddresses&&JSON.stringify(addresses)!==JSON.stringify(pinnedAddresses))
    throw new Error("As carteiras selecionadas mudaram; não misturar janelas.");
   pinnedAddresses=addresses;
   series.windows++;
   series.status="Janela "+series.windows+"/"+TARGETED_SERIES_WINDOWS+
     " concluída. "+obs.observations.reduce((n,x)=>n+Number(x.observed_events||0),0)+
     " evento(s) observados, sem ordens e sem promoção.";
   await refresh();
   renderTargetedSeries();
  }
  if(series.windows===TARGETED_SERIES_WINDOWS){
   series.status="Acompanhamento completo: 3 janelas de 30s, com pausas. "+
     "Consulte o histórico por carteira abaixo; atividade não comprova lucro.";
   pulseToast("Top 2: três janelas supervisionadas registradas e auditadas.");
  }
 }catch(e){
  series.status="Lote interrompido após "+series.windows+" janela(s): "+
   String(e?.message||"erro desconhecido").slice(0,160)+
   ". O histórico já persistido foi preservado.";
  console.error("Pulse targeted series",e);
  pulseToast("Acompanhamento interrompido; consulte o motivo na seção Scanner.");
 }finally{
  series.running=false;
  state.probeBusy=null;
  renderTargetedSeries();
  try{await refresh();}catch(e){console.error("Refresh targeted series",e);}
 }
}

async function observeTopCandidates(){
 if(state.campaign.running||state.probeBusy)
  return pulseToast("Conclua a observação em andamento antes de iniciar outra.");
 if(!state.session?.user?.id)return pulseToast("Entre no Pulse antes de observar candidatas.");
 if(document.visibilityState!=="visible")
  return pulseToast("Mantenha o Pulse visível durante a observação supervisionada.");
 var btn=el("targetObserveBtn");
 state.probeBusy="target";btn.disabled=true;btn.textContent="TOP 2 DO SCANNER 1 · OBSERVANDO…";
 el("targetObserveStatus").textContent="Acompanhando duas candidatas do último scanner por 30 segundos. SHADOW ONLY.";
 try{
  var r=await sb.functions.invoke("pulse-benchmark-feeds",{
    body:{duration_ms:30000,mode:"candidate_observation"}
  });
  if(r.error)throw r.error;
  var data=r.data||{},obs=data.targeted_observation;
  if(!data.ok||data.observation_mode!=="CANDIDATE_OBSERVE_ONLY"||
     !obs||!Array.isArray(obs.observations)||
     Number(data.shadow_entries_created||0)!==0)
    throw new Error(data.error||"OBSERVACAO_DIRECIONADA_INVALIDA");
  state.targetedObservation={...obs,checked_at:data.checked_at};
  pulseToast("Top 2 observado: "+obs.observations.reduce(function(n,w){return n+Number(w.observed_events||0);},0)+
    " evento(s). Nenhuma operação real ou promoção.");
  await refresh();
 }catch(e){
  console.error("pulse targeted observe",e);
  el("targetObserveStatus").textContent="Não foi possível concluir a observação. "+
   "Se o último scanner tiver mais de 24 horas, use SCANNER 1 · DESCOBRIR WALLETS · 30S antes de tentar novamente.";
  pulseToast("Observação dirigida indisponível. As wallets continuam sem alteração.");
 }finally{
  state.probeBusy=null;btn.disabled=false;btn.textContent="TOP 2 DO SCANNER 1 · OBSERVAR 30S";
  renderTargetedObservation();
 }
}

async function scanWallets(){
  if(state.probeBusy)return pulseToast("Outra observação está em andamento.");
  if(state.campaign.running)return pulseToast("Pause o lote SHADOW antes de iniciar um scanner separado.");
  var btn=el("scanWalletsBtn");
  state.probeBusy="scanner";btn.disabled=true; btn.textContent="SCANNER 1 · DESCOBRINDO WALLETS…";
  el("scanState").textContent="AO VIVO";
  try{
    var r=await sb.functions.invoke("pulse-scan-wallets",{body:{duration_ms:30000}});
    if(r.error) throw r.error;
    var data=r.data||{};
    if(!data.ok) throw new Error(data.error||"Falha no scanner");
    pulseToast("Scanner concluído: "+Number(data.trades_seen||0)+" trades observados · "+Number(data.candidate_count||0)+" candidata(s).");
    await refresh(true);
  }catch(e){
    console.error("pulse wallet scanner",e);
    pulseToast("Scanner não concluiu. Vou manter os dados anteriores.");
    el("scanState").textContent="ERRO";
  }finally{
    state.probeBusy=null;btn.disabled=false; btn.textContent="SCANNER 1 · DESCOBRIR WALLETS · 30S";
  }
}


async function runExitWindow(){
  if(state.probeBusy)return pulseToast("Outra observação está em andamento.");
  if(state.campaign.running)return pulseToast("Lote SHADOW em execução. Use o Exit Engine manual após a parada.");
  var btn=el("exitWindowBtn");
  state.probeBusy="exit";btn.disabled=true; btn.textContent="EXIT V2 MONITORANDO 30S…";
  try{
    var r=await sb.functions.invoke("pulse-exit-window",{body:{duration_ms:30000}});
    if(r.error) throw r.error;
    var data=r.data||{};
    if(!data.ok) throw new Error(data.error||"Exit Engine não concluiu");
    if(Number(data.open_before||0)===0) pulseToast("Exit Engine: nenhuma posição shadow aberta agora.");
    else if(Number(data.closed_count||0)>0) pulseToast("Exit Engine fechou "+Number(data.closed_count)+" posição(ões) shadow. Veja o P/L.");
    else pulseToast("Exit Engine V2 observou "+Number(data.marks||0)+" tick(s) válidos; "+
       (Object.values(data.rejected_ticks_by_reason||{}).reduce(function(a,b){return a+Number(b||0);},0))+
       " rejeitado(s). Sem preço válido, nenhuma saída é inventada.");
    await refresh(true);
    await loadShadowReport();
  }catch(e){
    console.error("pulse exit window",e);
    pulseToast("Exit Engine com erro. Nenhuma posição real foi afetada.");
  }finally{
    state.probeBusy=null;btn.disabled=false; btn.textContent="RODAR EXIT V2 · 30S";
  }
}

