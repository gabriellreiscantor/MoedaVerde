import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "./config.js";
import { fetchCandles, analyze, candleQuality } from "./engine.js?v=20261006-1520";

const sb=createClient(CONFIG.supabaseUrl,CONFIG.publishableKey);
const $=id=>document.getElementById(id);
const S={session:null,settings:null,installation:null,installations:[],status:null,calibrations:[],predictions:[],outcomes:[],trades:[],decisions:[],models:[],ranking:[],rankingAt:0,timer:null,cursor:0,chartCache:new Map(),engineBusy:false,engineBusySince:0,healthTimer:null,fullRefreshTimer:null,uiTimer:null,lastHealthAt:0,lastMarketAt:null,marketAudit:null,feedState:{kind:"unknown",message:"Aguardando primeira análise",retryAt:null},lastScanAt:null,lastScanBatch:[],nextScanAt:null,chartTf:5,activity:[],removeConfirm:null,liveChannel:null,versionTimer:null,operateConfirmUntil:0,authBootUserId:null,authBootPromise:null,lastDecisionNote:null,diagEvents:[],diagCommands:[],diagSyncEvents:[],diagSnapshots:[],diagSynthetic:[],diagCalibration:null,diagRelease:null,diagLoadedAt:0,diagDbRttMs:null,diagError:null,diagLoading:false,diagTimer:null,realtimeStatus:"UNKNOWN",realtimeChangedAt:0,clientErrors:[],learningSummary:null,learningLoadedAt:0,learningLoading:false,learningError:null,kronosShadowBusy:new Set(),outcomeResolveBusy:false};
const titles={dashboard:["Visão geral","Estado do laboratório em tempo real"],opportunities:["Oportunidades","Previsões recentes para +5 minutos"],models:["Aprendizado","Champion, Challengers e calibração histórica"],journal:["Diário","Operações DEMO sincronizadas"],connection:["Conexão","Vínculo e estado do Agent local"],diagnostics:["Diagnóstico","Saúde ponta a ponta e causa provável de falhas"],settings:["Configurações","Meta, risco e universo do scanner"]};
const APP_BUILD="20261008-0610";

function recordClientError(type,message){
  const text=String(message||"erro desconhecido").slice(0,500);
  S.clientErrors.unshift({type:String(type||"error"),message:text,at:Date.now()});
  S.clientErrors=S.clientErrors.slice(0,20);
  if($("page-diagnostics")?.classList.contains("active"))renderDiagnostics();
}

boot();

function withTimeout(promise,ms,label="Operação"){
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error(label+" demorou mais que "+Math.round(ms/1000)+"s. Tente novamente.")),ms);
  });
  return Promise.race([Promise.resolve(promise),timeout]).finally(()=>clearTimeout(timer));
}

async function ensureBootstrapped(session){
  const uid=session?.user?.id;
  if(!uid)return;
  if(S.authBootUserId===uid&&S.settings)return;
  if(S.authBootPromise)return S.authBootPromise;
  S.authBootPromise=(async()=>{
    await bootstrap();
    S.authBootUserId=uid;
  })();
  try{
    await S.authBootPromise;
  }finally{
    S.authBootPromise=null;
  }
}

function handleAuthEvent(event,session){
  if(event==="SIGNED_OUT"){
    S.session=null;
    S.authBootUserId=null;
    S.authBootPromise=null;
    stopAutoRefresh();
    showAuth();
    return;
  }

  if(event==="TOKEN_REFRESHED"){
    if(session)S.session=session;
    return;
  }

  if(session){
    S.session=session;
    showApp();
    if(["INITIAL_SESSION","SIGNED_IN","USER_UPDATED","PASSWORD_RECOVERY"].includes(event)){
      ensureBootstrapped(session).catch(e=>{
        console.error("auth bootstrap",e);
        toast("Falha ao carregar o painel",String(e?.message||e),"error");
      });
    }
  }
}

async function boot(){
  bind();
  window.addEventListener("error",e=>recordClientError("window",e?.message||e?.error?.message||"Erro JavaScript"));
  window.addEventListener("unhandledrejection",e=>recordClientError("promise",e?.reason?.message||e?.reason||"Promise rejeitada"));

  // IMPORTANT: never await Supabase API calls inside onAuthStateChange.
  // Supabase documents that doing so can deadlock the client and make later API calls hang.
  sb.auth.onAuthStateChange((event,session)=>{
    setTimeout(()=>handleAuthEvent(event,session),0);
  });

  try{
    const {data,error}=await withTimeout(sb.auth.getSession(),8000,"Leitura da sessão");
    if(error)throw error;
    S.session=data?.session||null;
    if(S.session){
      showApp();
      await ensureBootstrapped(S.session);
    }else{
      showAuth();
    }
  }catch(e){
    console.error("boot session",e);
    S.session=null;
    showAuth();
  }

  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden&&S.session){
      healthRefresh(true).catch(e=>console.warn("visibility health",e));
      refresh(false).catch(e=>console.warn("visibility refresh",e));
    }
  });
  window.addEventListener("online",()=>{
    if(S.session){
      healthRefresh(true).catch(e=>console.warn("online health",e));
      refresh(false).catch(e=>console.warn("online refresh",e));
    }
  });
}

function bind(){
  $("authForm").onsubmit=authSubmit;$("logout").onclick=async()=>{try{await withTimeout(sb.auth.signOut(),8000,"Saída")}catch(e){console.warn("signOut",e)}finally{S.session=null;S.authBootUserId=null;stopAutoRefresh();showAuth()}};
  $("togglePassword").onclick=togglePasswordVisibility;
  document.querySelectorAll(".nav").forEach(b=>b.onclick=()=>go(b.dataset.page));
  document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>go(b.dataset.go));
  $("settingsForm").onsubmit=saveSettings;$("claimForm").onsubmit=claimExtension;
  $("installations").onclick=handleInstallationAction;
  $("start").onclick=()=>startCentral();$("stop").onclick=()=>stopCentral();$("scan").onclick=()=>scan(true).catch(e=>console.error("manual scan",e));
  $("armAgent").onclick=()=>armAgent();$("disarmAgent").onclick=()=>disarmAgent();$("switchAgentAsset").onclick=()=>switchAgentAsset();
  if($("testBuyDemo"))$("testBuyDemo").onclick=()=>manualDemoTrade("BUY");
  if($("testSellDemo"))$("testSellDemo").onclick=()=>manualDemoTrade("SELL");
  if($("startOperate"))$("startOperate").onclick=()=>startOperating();
  if($("stopOperate"))$("stopOperate").onclick=()=>stopOperating();
  if($("unlockDemoAuto"))$("unlockDemoAuto").onclick=()=>toggleDemoAuto();
  if($("refreshDiagnostics"))$("refreshDiagnostics").onclick=()=>loadDiagnostics(true);
  if($("copyDiagnostics"))$("copyDiagnostics").onclick=()=>copyDiagnosticsSnapshot();
  $("refreshOpps").onclick=()=>refresh(true);$("refreshJournal").onclick=()=>refresh(true);$("chartSymbol").onchange=()=>drawChart(true);
  document.querySelectorAll("[data-tf]").forEach(b=>b.onclick=()=>{S.chartTf=Number(b.dataset.tf)||5;document.querySelectorAll("[data-tf]").forEach(x=>x.classList.toggle("active",x===b));$("chartTfLabel").textContent=S.chartTf===5?"Visualização agregada: 5 minutos":"Visualização: 1 minuto";drawChart(true)});
}
async function authSubmit(e){
  e.preventDefault();const email=$("email").value.trim(),password=$("password").value;
  $("authMsg").textContent="Aguarde...";
  const {error}=await sb.auth.signInWithPassword({email,password});
  $("authMsg").textContent=error?"E-mail ou senha inválidos.":"";
  if(error) toast("Não foi possível entrar","Confira seu e-mail e senha.","error");
}
function togglePasswordVisibility(){
  const input=$("password"),show=input.type==="password";
  input.type=show?"text":"password";
  $("eyeOpen").classList.toggle("hidden",show);
  $("eyeClosed").classList.toggle("hidden",!show);
  $("togglePassword").setAttribute("aria-label",show?"Ocultar senha":"Mostrar senha");
  $("togglePassword").title=show?"Ocultar senha":"Mostrar senha";
}
function showAuth(){$("auth").classList.remove("hidden");$("app").classList.add("hidden")}
function showApp(){$("auth").classList.add("hidden");$("app").classList.remove("hidden");$("userEmail").textContent=S.session?.user?.email||""}
function go(page){
  document.querySelectorAll(".nav").forEach(x=>x.classList.toggle("active",x.dataset.page===page));
  document.querySelectorAll(".page").forEach(x=>x.classList.remove("active"));
  $("page-"+page).classList.add("active");
  $("title").textContent=titles[page][0];$("subtitle").textContent=titles[page][1];
  renderPage(page);
  if(page==="models")loadLearningSummary(false).catch(e=>console.warn("learning summary",e));
  if(page==="diagnostics")loadDiagnostics(true).catch(e=>console.warn("diagnostics",e));
}
async function bootstrap(){
  sessionStorage.removeItem("mv_demo_auto_session");
  S.operateConfirmUntil=0;
  S.settings=readCachedSettings();
  render();
  ensureProfile().catch(()=>{});
  await refresh(false);
  await loadLearningSummary(true).catch(e=>console.warn("learning summary boot",e));
  render();
  startAutoRefresh();
  if(localStorage.getItem("mv_running")===null)localStorage.setItem("mv_running","1");
  if(localStorage.getItem("mv_running")==="1")startCentral(false);
}
async function ensureProfile(){
  const uid=S.session.user.id,key="mv_profile_ready_"+uid;
  if(localStorage.getItem(key)==="1")return;
  const [p,s]=await Promise.all([
    sb.from("mv_profiles").upsert({user_id:uid,display_name:(S.session.user.email||"").split("@")[0]},{onConflict:"user_id"}),
    sb.from("mv_settings").upsert({user_id:uid},{onConflict:"user_id",ignoreDuplicates:true})
  ]);
  if(!p.error&&!s.error)localStorage.setItem(key,"1");
}
async function refresh(force=false){
  if(!S.session)return;
  const uid=S.session.user.id;

  // Critical data first: paint the dashboard without waiting for history tables.
  const [set,ins]=await Promise.all([
    sb.from("mv_settings")
      .select("daily_target,daily_stop,max_consecutive_losses,max_trades_per_day,min_probability,min_margin,scan_interval_seconds,assets_per_round,symbols,operating_enabled,operating_mode,risk_session_started_at,updated_at")
      .eq("user_id",uid).maybeSingle(),
    sb.from("mv_installations")
      .select("install_id,label,platform,active,claimed_at,last_seen_at")
      .eq("user_id",uid).order("active",{ascending:false}).order("claimed_at",{ascending:false}).limit(20)
  ]);

  S.settings=set.data||S.settings||defaults();
  cacheSettings(S.settings);
  S.installations=(ins.data||[]).filter(x=>x.platform!=="cloud");
  await resolveLiveInstallation(true);
  render();

  // Secondary/history data loads after the useful UI is already visible.
  const [mods,preds,outs,trades,cals,decisions]=await Promise.all([
    sb.from("mv_model_registry")
      .select("model_key,name,family,slot,version,enabled,promoted_at,params")
      .eq("enabled",true).order("slot",{ascending:true}),
    sb.from("lab_predictions")
      .select("client_event_id,symbol,model_key,direction,confidence_score,buy_score,sell_score,calibrated_probability,regime,reasons,predicted_at,expires_at,entry_price")
      .order("predicted_at",{ascending:false}).limit(force?100:70),
    sb.from("lab_prediction_outcomes")
      .select("prediction_client_event_id,symbol,model_key,predicted_direction,outcome_direction,entry_price,outcome_price,is_correct,resolved_at")
      .order("resolved_at",{ascending:false}).limit(force?350:240),
    sb.from("lab_demo_actions")
      .select("client_event_id,opened_at,expires_at,settled_at,symbol,direction,stake,before_balance,after_balance,result,pnl,metadata")
      .order("opened_at",{ascending:false}).limit(force?100:70),
    sb.from("mv_platform_calibrations")
      .select("platform_key,page_key,profile_key,revision,metadata,verified_at,updated_at")
      .eq("active",true).order("updated_at",{ascending:false}),
    sb.from("mv_trade_decisions")
      .select("id,client_event_id,mode,symbol,direction,probability,margin,model_key,regime,reference_price,eligible,decision,block_reason,executed_command_id,risk_state,metadata,created_at")
      .order("created_at",{ascending:false}).limit(force?100:50)
  ]);

  const batches=[
    ["models",mods],["predictions",preds],["outcomes",outs],
    ["trades",trades],["calibrations",cals],["decisions",decisions]
  ];
  for(const [key,res] of batches){
    if(res?.error){
      console.warn("refresh "+key,res.error);
      recordClientError("refresh_"+key,res.error?.message||String(res.error));
      continue;
    }
    if(Array.isArray(res?.data))S[key]=res.data;
  }
  render();
}
function startAutoRefresh(){
  stopAutoRefresh();
  healthRefresh(true);
  S.healthTimer=setInterval(()=>healthRefresh(false),3000);
  S.fullRefreshTimer=setInterval(()=>{if(!document.hidden)refresh(false)},30000);
  S.uiTimer=setInterval(()=>{
    renderControlState();renderActivity();renderReadiness();renderHealth();
    if($("page-diagnostics")?.classList.contains("active"))renderDiagnostics();
  },1000);
  S.diagTimer=setInterval(()=>{
    if(!document.hidden&&$("page-diagnostics")?.classList.contains("active"))loadDiagnostics(false).catch(()=>{});
  },8000);
  try{
    S.liveChannel=sb.channel("mv-dashboard-live")
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_extension_status"},payload=>{
        const row=payload?.new;
        if(row&&S.installation&&row.install_id===S.installation.install_id){
          S.status={...(S.status||{}),...row};
          renderLiveState();
        }
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_commands"},()=>{
        healthRefresh(false);
        if($("page-diagnostics")?.classList.contains("active"))loadDiagnostics(false).catch(()=>{});
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_extension_events"},()=>{
        if($("page-diagnostics")?.classList.contains("active"))loadDiagnostics(false).catch(()=>{});
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_installations"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_demo_actions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_trade_decisions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_predictions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_prediction_outcomes"},()=>{
        refresh(false);
        loadLearningSummary(false).catch(()=>{});
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_model_registry"},()=>{
        refresh(false);
        loadLearningSummary(true).catch(()=>{});
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_learning_state"},()=>{
        loadLearningSummary(true).catch(()=>{});
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_settings"},()=>refresh(false))
      .subscribe(status=>{
        S.realtimeStatus=String(status||"UNKNOWN");
        S.realtimeChangedAt=Date.now();
        if($("page-diagnostics")?.classList.contains("active"))renderDiagnostics();
      });
  }catch(e){console.warn("realtime",e)}
}
function stopAutoRefresh(){
  if(S.healthTimer)clearInterval(S.healthTimer);
  if(S.fullRefreshTimer)clearInterval(S.fullRefreshTimer);
  if(S.uiTimer)clearInterval(S.uiTimer);
  if(S.versionTimer)clearInterval(S.versionTimer);
  if(S.diagTimer)clearInterval(S.diagTimer);
  if(S.liveChannel){try{sb.removeChannel(S.liveChannel)}catch{}}
  S.healthTimer=null;S.fullRefreshTimer=null;S.uiTimer=null;S.versionTimer=null;S.diagTimer=null;S.liveChannel=null;
}
async function checkForAppUpdate(){
  return {build:APP_BUILD,autoReload:false};
}
function renderLiveState(){
  const st=S.status,online=st&&Date.now()-new Date(st.updated_at).getTime()<90000;
  const clientLabel=localClientLabel(st);
  if($("bridgeState"))$("bridgeState").textContent=online?(clientLabel==="AGENT"?"Agent conectado":"Extensão conectada"):"Offline";
  if($("demoState"))$("demoState").textContent=st?.is_demo?"DEMO ✓":"DEMO ?";
  if($("currentSymbol"))$("currentSymbol").textContent=st?.current_symbol||"—";
  if($("expiry"))$("expiry").textContent=st?.expiry_minutes?st.expiry_minutes+" min":"5 min";
  if($("balance"))$("balance").textContent=money(st?.balance);
  if($("balanceMeta"))$("balanceMeta").textContent=online?(clientLabel==="AGENT"?"sincronizado pelo Agent":"sincronizado pela extensão"):"aguardando ponte local";
  renderPerformance();
  renderHealth();
  renderControlState();
  renderActivity();
  renderReadiness();
  renderModelWarRoom();
  if($("page-connection")?.classList.contains("active"))renderInstallations();
}
async function healthRefresh(forceChart=false){
  if(!S.session||document.hidden)return;
  S.lastHealthAt=Date.now();
  try{
    const age=S.status?.updated_at?Date.now()-new Date(S.status.updated_at).getTime():Infinity;
    if(!S.installation||age>15000){
      await resolveLiveInstallation(true);
    }else{
      const {data:st}=await sb.from("mv_extension_status")
        .select("install_id,extension_version,running,api_connected,supabase_connected,is_demo,expiry_minutes,current_symbol,balance,pending_predictions,resolved_predictions,synced_events,queue_size,last_message,metadata,updated_at")
        .eq("install_id",S.installation.install_id).maybeSingle();
      if(st)S.status=st;
    }
    const symbol=$("chartSymbol")?.value||S.settings?.symbols?.[0];
    if(symbol&&$("page-dashboard")?.classList.contains("active")){
      await drawChart(forceChart||false,true);
    }
    renderLiveState();
    resolveDuePredictionsFromLiveFeed().catch(e=>console.warn("precise outcome resolver",e));
    ensurePersistentDemoAutoArmed().catch(()=>{});
  }catch(e){console.warn("health refresh",e)}
}
function localClientLabel(status=S.status){
  const client=String(status?.metadata?.client_type||"extension").toLowerCase();
  return client==="agent"?"AGENT":"EXTENSÃO";
}
function renderHealth(){
  const st=S.status,extAge=st?.updated_at?Date.now()-new Date(st.updated_at).getTime():Infinity;
  const extOnline=extAge<90000;
  const clientLabel=localClientLabel(st);
  $("bridgePill").textContent=clientLabel+" "+(extOnline?"ONLINE":"OFFLINE");
  $("bridgePill").className="pill "+(extOnline?"ok":"warn");
  const marketAge=S.lastMarketAt?Date.now()-S.lastMarketAt:Infinity;
  const q=S.marketAudit?.quality;
  const fresh=q?!!q.fresh:marketAge<180000;
  const scannerRunning=localStorage.getItem("mv_running")==="1";
  const score=Number(q?.score);
  $("marketPill").textContent=!S.lastMarketAt
    ?"FEED · AGUARDANDO"
    :fresh
      ?"FEED "+(Number.isFinite(score)?score+"% · ":"")+"ATUAL"
      :"FEED DESATUALIZADO";
  $("marketPill").className="pill "+(fresh?"ok":"warn");
  $("autoPill").textContent="APRENDIZADO · AUTO";
  $("autoPill").className="pill ok";
}
function defaults(){return{daily_target:100,daily_stop:60,max_consecutive_losses:3,max_trades_per_day:12,min_probability:.62,min_margin:12,scan_interval_seconds:65,assets_per_round:2,operating_enabled:false,operating_mode:"SIMULATION",symbols:["BTC/USD","ETH/USD","EUR/USD","GBP/USD","USD/JPY","EUR/JPY","XAU/USD","XAG/USD"]}}
function readCachedSettings(){try{return{...defaults(),...JSON.parse(localStorage.getItem("mv_settings_cache")||"{}")}}catch{return defaults()}}
function cacheSettings(v){try{localStorage.setItem("mv_settings_cache",JSON.stringify(v||{}))}catch{}}
function render(){
  S.settings=S.settings||defaults();
  const st=S.status,online=st&&Date.now()-new Date(st.updated_at).getTime()<90000;
  const clientLabel=localClientLabel(st);
  $("bridgePill").textContent=clientLabel+" "+(online?"ONLINE":"OFFLINE");$("bridgePill").className="pill "+(online?"ok":"warn");
  $("bridgeState").textContent=online?(clientLabel==="AGENT"?"Agent conectado":"Extensão conectada"):"Offline";$("demoState").textContent=st?.is_demo?"DEMO ✓":"DEMO ?";$("currentSymbol").textContent=st?.current_symbol||"—";$("expiry").textContent=st?.expiry_minutes?st.expiry_minutes+" min":"5 min";
  $("balance").textContent=money(st?.balance);$("balanceMeta").textContent=online?(clientLabel==="AGENT"?"sincronizado pelo Agent":"sincronizado pela extensão"):"aguardando ponte local";
  renderPerformance();
  const resolvedTotal=Number(S.learningSummary?.resolved);
  const resolvedVisible=Number.isFinite(resolvedTotal)?resolvedTotal:S.outcomes.length;
  if($("resolved"))$("resolved").textContent=resolvedVisible;
  if($("pending")){
    const visiblePending=S.predictions.filter(p=>!outcomeForPrediction(p)).length;
    $("pending").textContent=visiblePending+" pend.";
  }
  const active=document.querySelector(".page.active")?.id?.replace("page-","")||"dashboard";
  renderPage(active);
  renderControlState();
  renderActivity();
  renderReadiness();
  renderOperatingMode();
  renderHealth();
}
function renderPage(page){
  if(page==="dashboard"){
    renderPredictions();renderModels();fillChartSymbols();renderPerformance();renderControlState();renderActivity();renderReadiness();renderOperatingMode();
    requestAnimationFrame(()=>drawChart(false));
  }else if(page==="opportunities")renderPredictions();
  else if(page==="models")renderModels();
  else if(page==="journal")renderJournal();
  else if(page==="connection")renderInstallations();
  else if(page==="settings")fillSettings();
}

function diagAge(value){
  const t=value?new Date(value).getTime():NaN;
  return Number.isFinite(t)?Date.now()-t:Infinity;
}
function diagDuration(ms){
  const n=Number(ms);
  if(!Number.isFinite(n)||n<0)return"—";
  if(n<1000)return Math.round(n)+" ms";
  if(n<60000)return(n/1000).toFixed(n<10000?1:0)+" s";
  return Math.floor(n/60000)+"m "+Math.round((n%60000)/1000)+"s";
}
function diagStateRank(state){
  return state==="bad"?3:state==="warn"?2:state==="idle"?1:0;
}
function diagStateLabel(state){
  return state==="bad"?"CRÍTICO":state==="warn"?"ATENÇÃO":state==="idle"?"PAUSADO":"OK";
}
function diagCommandLatency(cmd,field="completed_at"){
  if(!cmd?.created_at||!cmd?.[field])return null;
  return new Date(cmd[field]).getTime()-new Date(cmd.created_at).getTime();
}
function diagLatestPredictionAge(){
  const p=S.predictions?.[0];
  return p?.predicted_at?diagAge(p.predicted_at):Infinity;
}
function diagLatestDecisionAge(){
  const d=S.decisions?.[0];
  return d?.created_at?diagAge(d.created_at):Infinity;
}
function diagRecentCommands(minutes=60){
  const max=minutes*60000;
  return (S.diagCommands||[]).filter(x=>diagAge(x.created_at)<=max);
}
function diagLatestSynthetic(source){
  return (S.diagSynthetic||[]).find(x=>x.source===source)||null;
}
function diagSyntheticAge(source){
  const row=diagLatestSynthetic(source);
  return row?.checked_at?diagAge(row.checked_at):Infinity;
}
function diagSyntheticState(){
  const cloud=diagLatestSynthetic("supabase-cron");
  const external=diagLatestSynthetic("github-actions");
  const cloudAge=diagSyntheticAge("supabase-cron");
  const externalAge=diagSyntheticAge("github-actions");
  if((cloud&&cloud.ok===false)||(external&&external.ok===false)){
    return{state:"bad",label:"FALHA DETECTADA",detail:"Uma das camadas sintéticas detectou indisponibilidade.",cloud,external,cloudAge,externalAge};
  }
  if(!cloud&&!external){
    return{state:"warn",label:"INICIANDO",detail:"Ainda não há rodada sintética registrada.",cloud,external,cloudAge,externalAge};
  }
  const cloudFresh=cloud&&cloudAge<420000;
  const externalFresh=external&&externalAge<1200000;
  if(cloudFresh&&externalFresh&&cloud?.ok!==false&&external?.ok!==false){
    return{state:"ok",label:"2 CAMADAS OK",detail:"Supabase Cron e GitHub Actions estão reportando.",cloud,external,cloudAge,externalAge};
  }
  return{state:"warn",label:"MONITOR PARCIAL",detail:"Uma das camadas está atrasada ou ainda não reportou.",cloud,external,cloudAge,externalAge};
}
function diagLatestSnapshotAge(){
  const row=S.diagSnapshots?.[0];
  return row?.observed_at?diagAge(row.observed_at):Infinity;
}
function diagCurrentCalibrationRevision(){
  return Number(S.diagCalibration?.revision||0);
}
function diagAgentCalibrationRevision(){
  return Number(S.status?.metadata?.calibration_revision||0);
}
function diagAvailableSymbols(){
  return (S.status?.metadata?.availableSymbols||[]).map(x=>String(x).toUpperCase());
}
function diagCommandById(id){
  return id?(S.diagCommands||[]).find(x=>x.id===id)||null:null;
}
function diagHealthScore(nodes){
  const weights={site:1,supabase:2,agent:2,hezilex:3,feed:2,brain:1.5,commands:2,demo:2,watchdog:2};
  const values={ok:100,warn:55,idle:100,bad:0};
  let total=0,points=0;
  for(const n of nodes){
    const w=weights[n.key]||1;
    total+=w;
    points+=w*(values[n.state]??50);
  }
  return total?Math.round(points/total):0;
}
function diagnosticReadiness(){
  const st=S.status||{};
  const issues=diagnosticIssues();
  const critical=issues.some(x=>x.severity==="bad");
  const agentOnline=diagAge(st.updated_at)<45000;
  const scanner=localStorage.getItem("mv_running")==="1";
  const mode=effectiveOperatingMode();
  if(critical)return"BLOQUEADO";
  if(!navigator.onLine)return"SEM INTERNET";
  if(!agentOnline)return"AGENT OFFLINE";
  if(!st.running)return"AGENT DESARMADO";
  if(!st.is_demo||Number(st.expiry_minutes||0)!==5||Number(st.metadata?.calibrated||0)<8)return"HEZILEX NÃO PRONTA";
  if(!scanner)return"SCANNER PAUSADO";
  if(!S.settings?.operating_enabled)return"MODO OPERAR PAUSADO";
  if(mode==="SIMULATION")return"SIMULAÇÃO";
  const open=!!openTradeInfo();
  return open?"DEMO AUTO · OPERANDO":"DEMO AUTO · PRONTO";
}
function diagnosticIssues(){
  const issues=[];
  const st=S.status||{};
  const agentAge=diagAge(st.updated_at);
  const installAge=diagAge(S.installation?.last_seen_at);
  const cal=Number(st.metadata?.calibrated||0);
  const scanner=localStorage.getItem("mv_running")==="1";
  const scanMs=Math.max(60000,Number(S.settings?.scan_interval_seconds||240)*1000);
  const mode=effectiveOperatingMode();

  if(navigator.onLine===false){
    issues.push({severity:"bad",code:"BROWSER_OFFLINE",title:"Navegador sem internet",detail:"O site perdeu conectividade de rede; Supabase e feed não podem ser considerados confiáveis até a conexão voltar."});
  }

  const synthetic=diagSyntheticState();
  if(synthetic.cloud&&synthetic.cloud.ok===false){
    issues.push({severity:"bad",code:"WATCHDOG_CLOUD_FAIL",title:"Watchdog cloud detectou falha",detail:"A rodada Supabase Cron marcou indisponibilidade no site ou backend. Último check "+humanAge(synthetic.cloudAge)+"."});
  }else if(synthetic.cloud&&synthetic.cloudAge>420000){
    issues.push({severity:"warn",code:"WATCHDOG_CLOUD_STALE",title:"Watchdog cloud ficou silencioso",detail:"A última rodada do Supabase Cron foi há "+humanAge(synthetic.cloudAge)+". O esperado é até ~2 minutos."});
  }
  if(synthetic.external&&synthetic.external.ok===false){
    issues.push({severity:"bad",code:"WATCHDOG_EXTERNAL_FAIL",title:"Monitor externo detectou falha",detail:"O GitHub Actions, fora do Supabase e do Vercel, marcou indisponibilidade. Último check "+humanAge(synthetic.externalAge)+"."});
  }else if(synthetic.external&&synthetic.externalAge>1200000){
    issues.push({severity:"warn",code:"WATCHDOG_EXTERNAL_STALE",title:"Monitor externo está atrasado",detail:"Nenhuma rodada do GitHub Actions foi registrada nos últimos 20 minutos."});
  }

  if(S.diagError){
    issues.push({severity:"bad",code:"SUPABASE_DIAGNOSTICS",title:"Telemetria incompleta",detail:"A central não conseguiu carregar todas as fontes do Supabase: "+String(S.diagError)});
  }
  if(Number.isFinite(S.diagDbRttMs)&&S.diagDbRttMs>5000){
    issues.push({severity:"bad",code:"SUPABASE_LATENCY",title:"Supabase muito lento",detail:"A rodada de diagnóstico levou "+diagDuration(S.diagDbRttMs)+". Estados podem chegar atrasados."});
  }else if(Number.isFinite(S.diagDbRttMs)&&S.diagDbRttMs>2200){
    issues.push({severity:"warn",code:"SUPABASE_LATENCY",title:"Supabase com latência elevada",detail:"A rodada de diagnóstico levou "+diagDuration(S.diagDbRttMs)+"."});
  }

  if(S.realtimeStatus&&S.realtimeStatus!=="UNKNOWN"&&S.realtimeStatus!=="SUBSCRIBED"){
    const age=Date.now()-Number(S.realtimeChangedAt||Date.now());
    if(age>12000||["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(S.realtimeStatus)){
      issues.push({severity:"warn",code:"REALTIME_"+S.realtimeStatus,title:"Realtime do Supabase não está inscrito",detail:"Canal atual: "+S.realtimeStatus+". O polling continua ativo, mas eventos podem demorar mais para aparecer."});
    }
  }

  if(agentAge>45000){
    issues.push({severity:"bad",code:"AGENT_OFFLINE",title:"Agent sem heartbeat",detail:"Última atualização do status "+humanAge(agentAge)+". O fluxo Site → Agent está interrompido."});
  }else if(agentAge>15000){
    issues.push({severity:"warn",code:"AGENT_DELAY",title:"Heartbeat do Agent atrasado",detail:"O status do Agent está chegando mais lentamente que o esperado."});
  }
  if(Number.isFinite(installAge)&&Math.abs(installAge-agentAge)>45000){
    issues.push({severity:"warn",code:"HEARTBEAT_MISMATCH",title:"Fontes de heartbeat divergentes",detail:"mv_installations.last_seen_at e mv_extension_status.updated_at não estão avançando juntos."});
  }

  if(st.supabase_connected!==true&&agentAge<45000){
    issues.push({severity:"warn",code:"AGENT_SUPABASE_FLAG",title:"Agent não confirma Supabase",detail:"O heartbeat está chegando, mas o campo supabase_connected não está confirmado como true."});
  }

  if(!st.is_demo){
    issues.push({severity:"bad",code:"NOT_DEMO",title:"Conta DEMO não confirmada",detail:"Execução automática deve permanecer bloqueada até a Hezilex estar em Conta Demo."});
  }
  if(Number(st.expiry_minutes||0)!==5){
    issues.push({severity:"bad",code:"EXPIRY_NOT_5",title:"Expiração diferente de 5 minutos",detail:"A proteção operacional exige exatamente 5 minutos."});
  }
  if(cal<8){
    issues.push({severity:mode==="DEMO_AUTO"?"bad":"warn",code:"HEZILEX_HEALTH",title:"Hezilex não está 8/8",detail:"O health check passivo do Agent confirmou "+cal+"/8 requisitos operacionais nesta rodada."});
  }

  const cloudRev=diagCurrentCalibrationRevision(),agentRev=diagAgentCalibrationRevision();
  if(cloudRev&&agentRev&&cloudRev!==agentRev){
    issues.push({severity:"bad",code:"CALIBRATION_REVISION_MISMATCH",title:"Agent e cloud usam calibrações diferentes",detail:"Agent está na revisão "+agentRev+" e o Supabase na revisão "+cloudRev+"."});
  }

  const currentVersion=String(st.metadata?.agent_version||"").replace(/^agent-/,"");
  const latestVersion=String(S.diagRelease?.version||"");
  if(currentVersion&&latestVersion&&currentVersion!==latestVersion){
    issues.push({severity:S.diagRelease?.mandatory?"bad":"warn",code:"AGENT_OUTDATED",title:"Agent não está na versão estável atual",detail:"Instalado "+currentVersion+" · estável "+latestVersion+"."});
  }

  const snapshotAge=diagLatestSnapshotAge();
  if(scanner){
    if(!Number.isFinite(snapshotAge)){
      issues.push({severity:"warn",code:"FEED_NO_SNAPSHOT",title:"Scanner sem snapshot de mercado",detail:"O scanner está ativo, mas nenhum snapshot recente foi encontrado no Supabase."});
    }else if(snapshotAge>Math.max(600000,scanMs*2.5)){
      issues.push({severity:"warn",code:"FEED_STALE",title:"Feed sem atualização recente",detail:"Último snapshot Twelve Data "+humanAge(snapshotAge)+"."});
    }
  }
  const latestSnapshot=S.diagSnapshots?.[0];
  if(latestSnapshot&&String(latestSnapshot.market_source||"").toLowerCase()!=="twelvedata"){
    issues.push({severity:"warn",code:"FEED_SOURCE",title:"Fonte de mercado inesperada",detail:"O snapshot mais recente informa fonte "+String(latestSnapshot.market_source||"desconhecida")+"."});
  }

  const feedError=String(S.marketAudit?.error||"");
  if(feedError&&/twelve|janela|rate|limit|crédito|credito/i.test(feedError)){
    issues.push({severity:"warn",code:"FEED_THROTTLE",title:"Feed em janela de espera",detail:"A Twelve Data está temporariamente limitada; o broker está preservando a cota e aguardando nova janela."});
  }
  if(!localStorage.getItem("mv_td_key")){
    issues.push({severity:"bad",code:"NO_FEED_KEY",title:"Chave da Twelve Data ausente",detail:"O cérebro não consegue consultar novos candles sem a chave do feed neste navegador."});
  }

  const recent=diagRecentCommands(60);
  const stuck=recent.filter(c=>!["COMPLETED","FAILED"].includes(String(c.status||"").toUpperCase())&&diagAge(c.created_at)>30000);
  if(stuck.length){
    issues.push({severity:"bad",code:"COMMAND_STUCK",title:"Comando sem conclusão",detail:stuck.length+" comando(s) estão pendentes há mais de 30 segundos."});
  }

  const prep=recent.filter(c=>c.command_type==="PREPARE_DEMO_TRADE");
  const selectionFailures=[];
  for(const c of prep){
    const failed=String(c.status||"").toUpperCase()==="FAILED";
    const selecting=String(c.error_message||"").toLowerCase().includes("selecion");
    if(failed&&selecting)selectionFailures.push(c);else break;
  }
  if(selectionFailures.length>=2){
    const available=diagAvailableSymbols();
    const failedSymbols=[...new Set(selectionFailures.map(x=>String(x.symbol||"").toUpperCase()).filter(Boolean))];
    const advertised=failedSymbols.every(s=>available.some(a=>compact(a)===compact(s)));
    issues.push({
      severity:"bad",
      code:advertised?"HEZILEX_ASSET_SELECTOR_DRIFT":"ASSET_UNAVAILABLE",
      title:advertised?"Seletor de ativos da Hezilex está divergindo":"Ativos escolhidos não estão disponíveis",
      detail:advertised
        ? "O Agent anunciou "+failedSymbols.join(", ")+" como disponíveis, mas falhou ao selecioná-los em "+selectionFailures.length+" tentativas consecutivas. Isso aponta para busca/seletor da interface, não para o cérebro."
        : "Falhas consecutivas ao preparar "+failedSymbols.join(", ")+". Verifique disponibilidade atual na Hezilex."
    });
  }else{
    const failed=recent.find(c=>String(c.status||"").toUpperCase()==="FAILED");
    if(failed){
      issues.push({severity:"warn",code:"RECENT_COMMAND_FAIL",title:"Falha recente de comando",detail:(failed.command_type||"COMANDO")+" · "+(failed.error_message||"falha sem mensagem")});
    }
  }

  for(const d of (S.decisions||[]).filter(x=>x.executed_command_id).slice(0,20)){
    const cmd=diagCommandById(d.executed_command_id);
    if(!cmd)continue;
    const status=String(cmd.status||"").toUpperCase();
    if(status==="FAILED"&&d.decision!=="EXECUTION_FAILED"){
      issues.push({severity:"bad",code:"DECISION_COMMAND_MISMATCH",title:"Decisão e comando discordam",detail:(d.symbol||"—")+" está marcado "+d.decision+", mas o Agent devolveu FAILED: "+(cmd.error_message||"sem detalhe")});
      break;
    }
    if(status==="COMPLETED"&&d.decision==="EXECUTE_DEMO"&&diagAge(cmd.completed_at)>12000){
      issues.push({severity:"warn",code:"DECISION_CONFIRMATION_LAG",title:"Comando concluído sem confirmação na decisão",detail:(d.symbol||"—")+" foi concluído pelo Agent, mas a decisão ainda está aguardando confirmação."});
      break;
    }
  }

  const agentOpen=st.metadata?.openTrade||null;
  const dbOpen=(S.trades||[]).find(x=>!x.settled_at&&!x.result)||null;
  if(agentOpen&&!dbOpen&&diagAge(agentOpen.openedAt||agentOpen.opened_at)>30000){
    issues.push({severity:"warn",code:"OPEN_TRADE_NOT_PERSISTED",title:"Trade aberto no Agent sem registro DEMO",detail:"O Agent reporta uma operação aberta que ainda não apareceu em lab_demo_actions."});
  }
  if(!agentOpen&&dbOpen&&diagAge(dbOpen.opened_at)>90000){
    issues.push({severity:"warn",code:"OPEN_TRADE_AGENT_MISMATCH",title:"Banco mostra trade aberto, Agent não",detail:"Existe operação DEMO aberta no Supabase sem openTrade correspondente no heartbeat do Agent."});
  }

  if(dbOpen?.expires_at&&diagAge(dbOpen.expires_at)>120000){
    issues.push({severity:"bad",code:"SETTLEMENT_DELAY",title:"Liquidação DEMO atrasada",detail:"Existe uma operação cujo vencimento passou há mais de 2 minutos sem liquidação registrada."});
  }

  const latestSettled=(S.trades||[]).find(x=>x.settled_at&&Number.isFinite(Number(x.after_balance)));
  if(latestSettled&&Number.isFinite(Number(st.balance))&&diagAge(latestSettled.settled_at)<3600000){
    const diff=Math.abs(Number(st.balance)-Number(latestSettled.after_balance));
    if(diff>.02&&new Date(st.updated_at).getTime()>new Date(latestSettled.settled_at).getTime()){
      issues.push({severity:"warn",code:"BALANCE_MISMATCH",title:"Saldo do Agent difere da última liquidação",detail:"Diferença detectada: "+money(diff)+". Pode indicar operação externa, atraso de settlement ou leitura divergente."});
    }
  }

  if(scanner){
    const decisionAge=diagLatestDecisionAge();
    if(decisionAge>Math.max(900000,scanMs*3)){
      issues.push({severity:"warn",code:"BRAIN_STALE",title:"Scanner ativo sem decisão recente",detail:"Nenhuma decisão nova foi registrada dentro de três ciclos esperados."});
    }
  }

  const recentClient=(S.clientErrors||[]).filter(x=>Date.now()-x.at<300000);
  if(recentClient.length){
    issues.push({severity:"warn",code:"CLIENT_JS_ERROR",title:"Erro recente no navegador",detail:recentClient[0].message});
  }

  return issues.sort((a,b)=>diagStateRank(b.severity)-diagStateRank(a.severity));
}
function diagnosticNodes(){
  const st=S.status||{};
  const agentAge=diagAge(st.updated_at);
  const dbAge=S.diagLoadedAt?Date.now()-S.diagLoadedAt:Infinity;
  const cal=Number(st.metadata?.calibrated||0);
  const scanMs=Math.max(60000,Number(S.settings?.scan_interval_seconds||240)*1000);
  const snapAge=diagLatestSnapshotAge();
  const decAge=diagLatestDecisionAge();
  const scanner=localStorage.getItem("mv_running")==="1";
  const recent=diagRecentCommands(30);
  const failedRecent=recent.filter(c=>String(c.status||"").toUpperCase()==="FAILED");
  const stuck=recent.filter(c=>!["COMPLETED","FAILED"].includes(String(c.status||"").toUpperCase())&&diagAge(c.created_at)>30000);
  const open=openTradeInfo();
  const issues=diagnosticIssues();

  const siteBad=navigator.onLine===false;
  const siteWarn=(S.clientErrors||[]).some(x=>Date.now()-x.at<300000);
  const siteState=siteBad?"bad":siteWarn?"warn":"ok";

  let dbState="ok";
  if(S.diagError)dbState="bad";
  else if(dbAge>=30000||Number(S.diagDbRttMs)>2200||(["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(S.realtimeStatus)))dbState="warn";

  const agentState=agentAge<15000?"ok":agentAge<45000?"warn":"bad";

  const cloudRev=diagCurrentCalibrationRevision(),agentRev=diagAgentCalibrationRevision();
  const revisionOk=!cloudRev||!agentRev||cloudRev===agentRev;
  const hezOk=agentAge<45000&&!!st.is_demo&&Number(st.expiry_minutes||0)===5&&!!st.current_symbol&&cal===8&&revisionOk;
  const hezState=hezOk?"ok":agentAge>=45000?"bad":"warn";

  let feedState="ok",feedLabel="ATUAL";
  if(!localStorage.getItem("mv_td_key")){feedState="bad";feedLabel="SEM CHAVE"}
  else if(!Number.isFinite(snapAge)){feedState=scanner?"warn":"idle";feedLabel="SEM SNAPSHOT"}
  else if(snapAge>Math.max(600000,scanMs*2.5)){feedState="warn";feedLabel="DESATUALIZADO"}

  let brainState="ok",brainLabel=S.settings?.operating_enabled?(effectiveOperatingMode()==="DEMO_AUTO"?"DEMO AUTO":"SIMULAÇÃO"):"PRONTO";
  if(scanner&&decAge>Math.max(900000,scanMs*3)){brainState="warn";brainLabel="SEM DECISÃO RECENTE"}
  if(!scanner){brainState="idle";brainLabel="SCANNER PAUSADO"}

  let commandState=failedRecent.length?"warn":"ok",commandLabel=failedRecent.length?failedRecent.length+" FALHA(S)":"FLUXO OK";
  if(stuck.length){commandState="bad";commandLabel="COMANDO PRESO"}
  if(issues.some(x=>["HEZILEX_ASSET_SELECTOR_DRIFT","ASSET_UNAVAILABLE","DECISION_COMMAND_MISMATCH"].includes(x.code))){commandState="bad";commandLabel="PIPELINE DIVERGENTE"}

  let demoState="ok",demoLabel=open?"OPERAÇÃO ABERTA":"PRONTO";
  if(issues.some(x=>["SETTLEMENT_DELAY","OPEN_TRADE_NOT_PERSISTED","OPEN_TRADE_AGENT_MISMATCH"].includes(x.code))){demoState="bad";demoLabel="VERIFICAR"}

  return[
    {key:"site",name:"Site",state:siteState,label:siteBad?"OFFLINE":siteWarn?"ERRO RECENTE":"SESSÃO OK",detail:"Build "+APP_BUILD,meta:"Browser + UI"},
    {key:"supabase",name:"Supabase",state:dbState,label:dbState==="bad"?"ERRO":S.realtimeStatus==="SUBSCRIBED"?"REALTIME OK":"POLLING OK",detail:dbAge<Infinity?"Telemetria "+humanAge(dbAge):"Aguardando leitura",meta:Number.isFinite(S.diagDbRttMs)?"RTT "+diagDuration(S.diagDbRttMs):"RTT —"},
    {key:"agent",name:"Agent",state:agentState,label:agentAge<45000?(st.running?"ONLINE · ARMADO":"ONLINE · DESARMADO"):"OFFLINE",detail:"Heartbeat "+(Number.isFinite(agentAge)?humanAge(agentAge):"indisponível"),meta:st.metadata?.agent_version?"v"+String(st.metadata.agent_version).replace(/^agent-/,""):"versão —"},
    {key:"hezilex",name:"Hezilex",state:hezState,label:hezOk?"8/8 · OPERACIONAL":"VERIFICAR",detail:(st.is_demo?"DEMO":"conta ?")+" · "+(st.expiry_minutes||"—")+" min · "+(st.current_symbol||"sem ativo"),meta:"calibração r"+(agentRev||"—")},
    {key:"feed",name:"Twelve Data",state:feedState,label:feedLabel,detail:Number.isFinite(snapAge)?"Snapshot "+humanAge(snapAge):"Sem snapshot",meta:S.diagSnapshots?.[0]?.symbol||"broker de dados"},
    {key:"brain",name:"Cérebro",state:brainState,label:brainLabel,detail:Number.isFinite(decAge)?"Última decisão "+humanAge(decAge):"Sem decisão",meta:scanner?"Scanner ativo":"Scanner parado"},
    {key:"commands",name:"Comandos",state:commandState,label:commandLabel,detail:recent.length?recent.length+" comando(s) nos últimos 30 min":"Sem comandos recentes",meta:"Site → Agent"},
    {key:"demo",name:"Execução DEMO",state:demoState,label:demoLabel,detail:open?((open.symbol||"operação")+" · "+(open.direction||"")):"Nenhuma operação aberta",meta:"Liquidação + Diário"},
    (()=>{const w=diagSyntheticState();return{key:"watchdog",name:"Watchdog",state:w.state,label:w.label,detail:w.detail,meta:"Cloud + externo"}})()
  ];
}
async function loadDiagnostics(force=false){
  if(!S.session||S.diagLoading)return;
  if(!force&&S.diagLoadedAt&&Date.now()-S.diagLoadedAt<3500){renderDiagnostics();return}
  S.diagLoading=true;
  if($("refreshDiagnostics")){$("refreshDiagnostics").disabled=true;$("refreshDiagnostics").textContent="Atualizando…";}
  const started=performance.now();
  try{
    const uid=S.session.user.id;
    const installId=S.installation?.install_id||null;
    const eventsQ=sb.from("mv_extension_events")
      .select("id,install_id,event_type,step,ok,message,details,extension_version,created_at")
      .eq("user_id",uid).order("created_at",{ascending:false}).limit(80);
    const commandsQ=sb.from("mv_commands")
      .select("id,install_id,command_type,symbol,direction,status,error_message,created_at,acknowledged_at,completed_at")
      .eq("user_id",uid).order("created_at",{ascending:false}).limit(100);
    const statusQ=installId
      ? sb.from("mv_extension_status")
          .select("install_id,extension_version,running,api_connected,supabase_connected,is_demo,expiry_minutes,current_symbol,balance,pending_predictions,resolved_predictions,synced_events,queue_size,last_message,metadata,updated_at")
          .eq("install_id",installId).maybeSingle()
      : Promise.resolve({data:null,error:null});
    const syncQ=installId
      ? sb.from("lab_sync_events")
          .select("id,install_id,event_type,extension_version,created_at")
          .eq("install_id",installId).order("created_at",{ascending:false}).limit(40)
      : Promise.resolve({data:[],error:null});
    const snapshotsQ=installId
      ? sb.from("lab_market_snapshots")
          .select("symbol,observed_at,market_source,current_price,created_at")
          .eq("install_id",installId).order("observed_at",{ascending:false}).limit(24)
      : Promise.resolve({data:[],error:null});
    const calibrationQ=sb.from("mv_platform_calibrations")
      .select("revision,metadata,verified_at,updated_at,source_install_id")
      .eq("platform_key","hezilex").eq("page_key","traderoom").eq("profile_key","default").eq("active",true)
      .order("updated_at",{ascending:false}).limit(1).maybeSingle();
    const releaseQ=sb.from("mv_agent_releases")
      .select("version,channel,platform,mandatory,published_at")
      .eq("active",true).eq("channel","stable").eq("platform","windows-x64")
      .order("published_at",{ascending:false}).limit(1).maybeSingle();
    const syntheticQ=sb.from("mv_synthetic_checks")
      .select("source,ok,site_ok,site_status,site_latency_ms,site_build,db_ok,db_latency_ms,details,checked_at")
      .order("checked_at",{ascending:false}).limit(40);

    const [events,commands,status,sync,snapshots,calibration,release,syntheticRows]=await Promise.all([
      eventsQ,commandsQ,statusQ,syncQ,snapshotsQ,calibrationQ,releaseQ,syntheticQ
    ]);
    S.diagDbRttMs=performance.now()-started;
    const err=events.error||commands.error||status.error||sync.error||snapshots.error||calibration.error||release.error||syntheticRows.error;
    if(err)throw err;

    S.diagEvents=events.data||[];
    S.diagCommands=commands.data||[];
    S.diagSyncEvents=sync.data||[];
    S.diagSnapshots=snapshots.data||[];
    S.diagSynthetic=syntheticRows.data||[];
    S.diagCalibration=calibration.data||null;
    S.diagRelease=release.data||null;
    if(status.data)S.status={...(S.status||{}),...status.data};
    S.diagLoadedAt=Date.now();
    S.diagError=null;
  }catch(e){
    S.diagDbRttMs=performance.now()-started;
    console.error("loadDiagnostics",e);
    S.diagError=String(e?.message||e);
  }finally{
    S.diagLoading=false;
    if($("refreshDiagnostics")){$("refreshDiagnostics").disabled=false;$("refreshDiagnostics").textContent="Atualizar agora";}
    renderDiagnostics();
  }
}
function diagnosticTimeline(){
  const rows=[];
  for(const e of S.diagEvents||[]){
    rows.push({
      at:new Date(e.created_at).getTime(),
      source:e.event_type==="demo_settlement"?"DEMO":"AGENT",
      state:e.ok===false?"bad":e.ok===true?"ok":"info",
      title:(e.step?e.step+" · ":"")+String(e.event_type||"evento").replaceAll("_"," "),
      detail:e.message||"Evento de telemetria",
      meta:e.extension_version||""
    });
  }
  for(const c of S.diagCommands||[]){
    const status=String(c.status||"").toUpperCase();
    const state=status==="FAILED"?"bad":status==="COMPLETED"?"ok":"warn";
    const label=[c.command_type,c.symbol,c.direction].filter(Boolean).join(" · ");
    const latency=diagCommandLatency(c);
    rows.push({
      at:new Date(c.created_at).getTime(),
      source:"COMANDO",
      state,
      title:label||"Comando",
      detail:c.error_message||status,
      meta:latency!=null?diagDuration(latency):status
    });
  }
  for(const d of (S.decisions||[]).slice(0,30)){
    const bad=d.decision==="EXECUTION_FAILED";
    const blocked=d.decision==="BLOCKED";
    rows.push({
      at:new Date(d.created_at).getTime(),
      source:"CÉREBRO",
      state:bad?"bad":blocked?"warn":"ok",
      title:(d.decision||"DECISÃO")+" · "+(d.symbol||"—")+" · "+(d.direction||"—"),
      detail:(blocked?humanDecisionReason(d.block_reason):("Prob. "+pct(Number(d.probability||0))+" · margem "+(d.margin??"—"))),
      meta:d.mode||"SIMULATION"
    });
  }
  for(const t of (S.trades||[]).slice(0,20)){
    const result=String(t.result||"ABERTA").toUpperCase();
    rows.push({
      at:new Date(t.opened_at).getTime(),
      source:"DEMO",
      state:result==="WIN"?"ok":result==="LOSS"?"trade-loss":result==="ABERTA"?"warn":"info",
      title:(t.symbol||"—")+" · "+(t.direction||"—")+" · "+result,
      detail:t.settled_at?("P/L "+moneySigned(t.pnl)):"Aguardando liquidação",
      meta:t.settled_at?"liquidada":"aberta"
    });
  }
  for(const s of S.diagSyncEvents||[]){
    rows.push({
      at:new Date(s.created_at).getTime(),
      source:"SYNC",
      state:"info",
      title:String(s.event_type||"sync").replaceAll("_"," "),
      detail:"Evento de sincronização",
      meta:s.extension_version||""
    });
  }
  return rows.filter(x=>Number.isFinite(x.at)).sort((a,b)=>b.at-a.at).slice(0,50);
}
function renderDiagnostics(){
  if(!$("page-diagnostics"))return;
  const nodes=diagnosticNodes();
  const issues=diagnosticIssues();
  const bad=nodes.filter(x=>x.state==="bad").length;
  const warns=nodes.filter(x=>x.state==="warn").length;
  const score=diagHealthScore(nodes);
  const label=bad?"ATENÇÃO CRÍTICA":warns?"ATENÇÃO NECESSÁRIA":"SISTEMA OPERACIONAL";
  const headline=issues[0]||null;
  const readiness=diagnosticReadiness();

  if($("diagScore"))$("diagScore").textContent=score;
  if($("diagScoreRing")){
    $("diagScoreRing").style.setProperty("--diag-score",score+"%");
    $("diagScoreRing").className="diag-score-ring "+(bad?"bad":warns?"warn":"ok");
  }
  if($("diagOverallLabel"))$("diagOverallLabel").textContent=label;
  if($("diagOverallText"))$("diagOverallText").textContent=bad
    ?"Existe pelo menos uma inconsistência que pode impedir ou mascarar a execução ponta a ponta. A causa provável está priorizada abaixo."
    :warns
      ?"O núcleo está respondendo, mas há sinais de degradação ou divergência que merecem atenção."
      :"As fontes monitoradas concordam entre si dentro das janelas esperadas.";
  if($("diagBuild"))$("diagBuild").textContent=APP_BUILD;
  if($("diagAgentVersion"))$("diagAgentVersion").textContent=(S.status?.metadata?.agent_version||S.status?.extension_version||"—")+(S.diagRelease?.version?" / estável "+S.diagRelease.version:"");
  if($("diagUpdatedAt"))$("diagUpdatedAt").textContent=S.diagLoadedAt?humanAge(Date.now()-S.diagLoadedAt):"aguardando";
  if($("diagReadiness"))$("diagReadiness").textContent=readiness;

  if($("diagHeadline")){
    $("diagHeadline").innerHTML=headline
      ? '<div class="diag-headline-box '+headline.severity+'"><span>'+diagStateLabel(headline.severity)+'</span><strong>'+esc(headline.title)+'</strong><small>'+esc(headline.detail)+'</small></div>'
      : '<div class="diag-headline-box ok"><span>FONTES CONSISTENTES</span><strong>Nenhuma divergência operacional detectada</strong><small>A central continuará cruzando as fontes automaticamente.</small></div>';
  }

  if($("diagChain")){
    $("diagChain").innerHTML=nodes.map((n,i)=>
      '<div class="diag-node '+n.state+'">'+
        '<div class="diag-node-top"><span class="diag-node-index">'+String(i+1).padStart(2,"0")+'</span><i></i></div>'+
        '<strong>'+esc(n.name)+'</strong>'+
        '<b>'+esc(n.label)+'</b>'+
        '<small>'+esc(n.detail)+'</small>'+
        '<em>'+esc(n.meta||"")+'</em>'+
      '</div>'
    ).join("");
  }

  if($("diagSynthetic")){
    const sources=[
      {key:"supabase-cron",title:"Watchdog Cloud",subtitle:"Executa dentro da infraestrutura Supabase a cada ~2 min.",maxAge:420000},
      {key:"github-actions",title:"Watchdog Externo",subtitle:"Executa no GitHub Actions, fora do Supabase e do Vercel.",maxAge:1200000}
    ];
    $("diagSynthetic").innerHTML=sources.map(s=>{
      const row=diagLatestSynthetic(s.key);
      const age=diagSyntheticAge(s.key);
      const state=!row?"warn":row.ok===false?"bad":age>s.maxAge?"warn":"ok";
      const label=!row?"AGUARDANDO":row.ok===false?"FALHA":age>s.maxAge?"ATRASADO":"ONLINE";
      return '<article class="diag-synthetic-card '+state+'">'+
        '<div class="diag-synthetic-top"><div><span>'+esc(s.title)+'</span><small>'+esc(s.subtitle)+'</small></div><b>'+label+'</b></div>'+
        '<div class="diag-synthetic-metrics">'+
          '<div><span>Último check</span><b>'+(row?humanAge(age):"—")+'</b></div>'+
          '<div><span>Site</span><b class="'+(row?.site_ok?"buy":"")+'">'+(row?(row.site_ok?"OK":"FALHA"):"—")+'</b></div>'+
          '<div><span>Supabase</span><b class="'+(row?.db_ok?"buy":"")+'">'+(row?(row.db_ok?"OK":"FALHA"):"—")+'</b></div>'+
          '<div><span>Build visto</span><b>'+esc(row?.site_build||"—")+'</b></div>'+
        '</div>'+
        '<div class="diag-synthetic-foot"><span>Site '+(row?.site_latency_ms!=null?diagDuration(row.site_latency_ms):"—")+'</span><span>DB '+(row?.db_latency_ms!=null?diagDuration(row.db_latency_ms):"—")+'</span></div>'+
      '</article>';
    }).join("");
  }

    if($("diagIssueCount")){
    $("diagIssueCount").textContent=issues.length?issues.length+" ALERTA"+(issues.length===1?"":"S"):"0 ALERTAS";
    $("diagIssueCount").className="pill "+(bad?"warn":warns?"warn":"ok");
  }
  if($("diagIssues")){
    $("diagIssues").innerHTML=issues.length
      ? issues.map(x=>
          '<div class="diag-issue '+x.severity+'">'+
            '<div class="diag-issue-icon">'+(x.severity==="bad"?"!":"•")+'</div>'+
            '<div><span>'+esc(x.code)+'</span><strong>'+esc(x.title)+'</strong><p>'+esc(x.detail)+'</p></div>'+
          '</div>'
        ).join("")
      : '<div class="diag-clear"><i></i><div><strong>Nenhum problema operacional detectado</strong><small>Site, Supabase, Agent, Hezilex, feed, cérebro e pipeline estão consistentes entre as fontes monitoradas.</small></div></div>';
  }

  const commands=S.diagCommands||[];
  const completed=commands.filter(c=>String(c.status).toUpperCase()==="COMPLETED");
  const completeLatencies=completed.map(c=>diagCommandLatency(c)).filter(Number.isFinite);
  const avgComplete=completeLatencies.length?completeLatencies.reduce((a,b)=>a+b,0)/completeLatencies.length:null;
  const latestCommand=commands[0];
  const recentFail=commands.find(c=>String(c.status).toUpperCase()==="FAILED");
  const cal=Number(S.status?.metadata?.calibrated||0);
  const agentAge=diagAge(S.status?.updated_at);
  const snapAge=diagLatestSnapshotAge();
  const latestDecisionAge=diagLatestDecisionAge();

  if($("diagMetrics")){
    $("diagMetrics").innerHTML=
      '<div><span>Supabase RTT</span><b class="'+(Number(S.diagDbRttMs)>2200?"sell":"buy")+'">'+(Number.isFinite(S.diagDbRttMs)?diagDuration(S.diagDbRttMs):"—")+'</b><small>rodada completa da telemetria</small></div>'+
      '<div><span>Realtime</span><b class="'+(S.realtimeStatus==="SUBSCRIBED"?"buy":"")+'">'+esc(S.realtimeStatus||"—")+'</b><small>eventos push + fallback por polling</small></div>'+
      '<div><span>Heartbeat Agent</span><b class="'+(agentAge<15000?"buy":agentAge<45000?"":"sell")+'">'+(Number.isFinite(agentAge)?diagDuration(agentAge):"—")+'</b><small>'+esc(S.status?.last_message||"sem mensagem")+'</small></div>'+
      '<div><span>Agent instalado</span><b>'+esc(S.status?.metadata?.agent_version||"—")+'</b><small>estável '+esc(S.diagRelease?.version||"—")+'</small></div>'+
      '<div><span>Latência média comando</span><b>'+(avgComplete==null?"—":diagDuration(avgComplete))+'</b><small>'+completed.length+' comandos concluídos na amostra</small></div>'+
      '<div><span>Fila Agent</span><b>'+Number(S.status?.queue_size||0)+'</b><small>eventos aguardando sync</small></div>'+
      '<div><span>Health Hezilex</span><b class="'+(cal===8?"buy":"sell")+'">'+cal+'/8</b><small>cloud r'+esc(S.diagCalibration?.revision??"—")+' · agent r'+esc(S.status?.metadata?.calibration_revision??"—")+'</small></div>'+
      '<div><span>Ativo Hezilex</span><b>'+esc(S.status?.current_symbol||"—")+'</b><small>'+(S.status?.is_demo?"Conta Demo":"conta não confirmada")+' · '+esc(S.status?.expiry_minutes??"—")+' min</small></div>'+
      '<div><span>Feed mais recente</span><b>'+(Number.isFinite(snapAge)?humanAge(snapAge):"—")+'</b><small>'+esc(S.diagSnapshots?.[0]?.symbol||"sem snapshot")+' · '+esc(S.diagSnapshots?.[0]?.market_source||"—")+'</small></div>'+
      '<div><span>Última decisão</span><b>'+(Number.isFinite(latestDecisionAge)?humanAge(latestDecisionAge):"—")+'</b><small>'+esc(S.decisions?.[0]?.decision||"sem decisão")+'</small></div>'+
      '<div><span>Último comando</span><b>'+esc(latestCommand?.command_type||"—")+'</b><small>'+esc(latestCommand?.status||"sem comandos")+'</small></div>'+
      '<div><span>Última falha</span><b class="'+(recentFail?"sell":"buy")+'">'+(recentFail?humanAge(diagAge(recentFail.created_at)):"nenhuma")+'</b><small>'+esc(recentFail?.error_message||"pipeline limpo")+'</small></div>';
  }

  const timeline=diagnosticTimeline();
  if($("diagTimeline")){
    $("diagTimeline").innerHTML=timeline.length
      ? timeline.slice(0,30).map(r=>
          '<div class="diag-event '+r.state+'">'+
            '<div class="diag-event-time">'+new Date(r.at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"})+'</div>'+
            '<div class="diag-event-source">'+esc(r.source)+'</div>'+
            '<div class="diag-event-copy"><strong>'+esc(r.title)+'</strong><small>'+esc(r.detail)+'</small></div>'+
            '<div class="diag-event-meta">'+esc(r.meta||"")+'</div>'+
          '</div>'
        ).join("")
      : '<div class="empty">Ainda não há eventos suficientes para montar a linha do tempo.</div>';
  }

  if($("diagCommands")){
    $("diagCommands").innerHTML=commands.length
      ? commands.slice(0,14).map(c=>{
          const status=String(c.status||"").toUpperCase();
          const state=status==="FAILED"?"bad":status==="COMPLETED"?"ok":"warn";
          const ack=diagCommandLatency(c,"acknowledged_at");
          const done=diagCommandLatency(c,"completed_at");
          return '<div class="diag-command '+state+'">'+
            '<div class="diag-command-top"><strong>'+esc(c.command_type||"—")+'</strong><span>'+esc(status||"—")+'</span></div>'+
            '<small>'+esc([c.symbol,c.direction].filter(Boolean).join(" · ")||"sem ativo")+'</small>'+
            '<div class="diag-command-latency"><span>ACK <b>'+diagDuration(ack)+'</b></span><span>DONE <b>'+diagDuration(done)+'</b></span></div>'+
            (c.error_message?'<p>'+esc(c.error_message)+'</p>':"")+
          '</div>';
        }).join("")
      : '<div class="empty">Nenhum comando registrado.</div>';
  }
}
function diagnosticsSnapshotText(){
  const nodes=diagnosticNodes();
  const issues=diagnosticIssues();
  const timeline=diagnosticTimeline().slice(0,12);
  const lines=[
    "MOEDAVERDE · DIAGNÓSTICO SANITIZADO",
    "Gerado: "+new Date().toLocaleString("pt-BR"),
    "Build: "+APP_BUILD,
    "Agent: "+(S.status?.metadata?.agent_version||S.status?.extension_version||"—"),
    "Instalação ativa: "+(S.installation?.install_id||"—"),
    "",
    "SAÚDE:"
  ];
  for(const n of nodes)lines.push("- "+n.name+": "+diagStateLabel(n.state)+" · "+n.label+" · "+n.detail);
  const sw=diagSyntheticState();
  lines.push("","WATCHDOG:");
  lines.push("- Cloud: "+(sw.cloud?(sw.cloud.ok?"OK":"FALHA")+" · "+humanAge(sw.cloudAge):"sem rodada"));
  lines.push("- Externo: "+(sw.external?(sw.external.ok?"OK":"FALHA")+" · "+humanAge(sw.externalAge):"sem rodada"));
  lines.push("","ALERTAS:");
  if(!issues.length)lines.push("- Nenhum alerta detectado.");
  else for(const x of issues)lines.push("- ["+diagStateLabel(x.severity)+"] "+x.code+" · "+x.title+" · "+x.detail);
  lines.push("","EVENTOS RECENTES:");
  for(const r of timeline)lines.push("- "+new Date(r.at).toLocaleTimeString("pt-BR")+" · "+r.source+" · "+r.title+" · "+r.detail);
  lines.push("","Observação: este snapshot não inclui senhas, bridge token, API key ou credenciais.");
  return lines.join("\n");
}
async function copyDiagnosticsSnapshot(){
  try{
    await loadDiagnostics(true);
    const value=diagnosticsSnapshotText();
    if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(value);
    else{
      const t=document.createElement("textarea");t.value=value;t.style.position="fixed";t.style.opacity="0";document.body.appendChild(t);t.select();document.execCommand("copy");t.remove();
    }
    toast("Diagnóstico copiado","Snapshot sanitizado pronto para colar no ChatGPT.","success");
  }catch(e){
    toast("Não foi possível copiar",String(e?.message||e),"error");
  }
}

async function freshUserAccessToken(){
  let {data:{session},error}=await sb.auth.getSession();
  if(error)throw error;
  if(!session)throw new Error("Sua sessão expirou. Entre novamente.");
  const expiresAt=Number(session.expires_at||0)*1000;
  if(expiresAt&&expiresAt<Date.now()+60000){
    const refreshed=await sb.auth.refreshSession();
    if(refreshed.error||!refreshed.data?.session)throw refreshed.error||new Error("Não foi possível renovar sua sessão.");
    session=refreshed.data.session;
  }
  S.session=session;
  return session.access_token;
}
function fillSettings(){
  const x=S.settings||defaults();
  ["daily_target","daily_stop","min_probability","min_margin","max_consecutive_losses","max_trades_per_day","scan_interval_seconds","assets_per_round"].forEach(k=>{if($(k))$(k).value=x[k]??""});
  if($("symbols"))$("symbols").value=(x.symbols||[]).join("\n");
  if($("tdKey"))$("tdKey").value=localStorage.getItem("mv_td_key")||"";
  if($("settingsOverview")){
    const api=!!localStorage.getItem("mv_td_key");
    $("settingsOverview").innerHTML=
      '<div><span>Feed</span><b class="'+(api?"buy":"sell")+'">'+(api?"CONFIGURADO":"SEM CHAVE")+'</b></div>'+
      '<div><span>Ativos</span><b>'+((x.symbols||[]).length)+'</b></div>'+
      '<div><span>Filtro mínimo</span><b>'+pct(Number(x.min_probability||0))+'</b></div>'+
      '<div><span>Scan</span><b>'+Number(x.scan_interval_seconds||0)+'s</b></div>';
  }
}
async function saveSettings(e){
  e.preventDefault();const uid=S.session.user.id;
  const row={user_id:uid,daily_target:+$("daily_target").value,daily_stop:+$("daily_stop").value,min_probability:+$("min_probability").value,min_margin:+$("min_margin").value,max_consecutive_losses:+$("max_consecutive_losses").value,max_trades_per_day:+$("max_trades_per_day").value,scan_interval_seconds:Math.max(60,+$("scan_interval_seconds").value),assets_per_round:Math.max(1,Math.min(8,+$("assets_per_round").value)),symbols:$("symbols").value.split(/[\n,;]+/).map(s=>s.trim().toUpperCase()).filter(Boolean),updated_at:new Date().toISOString()};
  localStorage.setItem("mv_td_key",$("tdKey").value.trim());
  const {error}=await sb.from("mv_settings").upsert(row,{onConflict:"user_id"});$("settingsMsg").textContent=error?error.message:"Configurações salvas.";if(error){toast("Erro ao salvar",error.message,"error")}else{toast("Configurações salvas","Os novos parâmetros já estão ativos.");S.settings={...S.settings,...row};cacheSettings(S.settings);render()}
}
async function claimExtension(e){
  e.preventDefault();$("claimMsg").textContent="Vinculando...";
  try{
    const accessToken=await freshUserAccessToken();
    const body={action:"claim",install_id:$("installId").value.trim(),bridge_token:$("bridgeToken").value.trim(),label:"MoedaVerde Local"};
    const r=await fetch(CONFIG.bridgeUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":CONFIG.publishableKey,"Authorization":"Bearer "+accessToken},body:JSON.stringify(body)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok&&j.error==="invalid_user_token"){
      const refreshed=await sb.auth.refreshSession();
      if(refreshed.error||!refreshed.data?.session)throw refreshed.error||new Error("Sua sessão expirou. Entre novamente.");
      S.session=refreshed.data.session;
      const retry=await fetch(CONFIG.bridgeUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":CONFIG.publishableKey,"Authorization":"Bearer "+S.session.access_token},body:JSON.stringify(body)});
      const retryJson=await retry.json().catch(()=>({}));
      $("claimMsg").textContent=retry.ok?"Ponte local vinculada.":(retryJson.error||"Falha ao vincular");
      if(!retry.ok)throw new Error(retryJson.error||"Falha ao vincular");
    }else if(!r.ok){
      $("claimMsg").textContent=j.error||"Falha ao vincular";
      throw new Error(j.error||"Falha ao vincular");
    }else{
      $("claimMsg").textContent="Ponte local vinculada.";
    }
    toast("Ponte local vinculada","Agent ou extensão agora é a única conexão Hezilex ativa.");
    $("installId").value="";$("bridgeToken").value="";
    await refresh();
    go("connection");
  }catch(err){
    const msg=String(err?.message||err);
    $("claimMsg").textContent=msg;
    toast("Falha ao vincular",msg,"error");
  }
}
function renderInstallations(){
  const el=$("installations"),rows=S.installations||[];
  const cal=S.calibrations.find(x=>x.platform_key==="hezilex"&&x.page_key==="traderoom");
  const count=cal?Number(cal.metadata?.selector_count||S.status?.metadata?.calibrated||0):Number(S.status?.metadata?.calibrated||0);
  const liveAge=S.status?.updated_at?Date.now()-new Date(S.status.updated_at).getTime():Infinity;
  const online=liveAge<60000;
  const demo=!!S.status?.is_demo;
  const five=Number(S.status?.expiry_minutes||0)===5;

  if($("connectionSummary")){
    $("connectionSummary").innerHTML=
      '<div><span>Agent</span><b class="'+(online?"buy":"sell")+'">'+(online?"ONLINE":"OFFLINE")+'</b></div>'+
      '<div><span>Conta</span><b class="'+(demo?"buy":"sell")+'">'+(demo?"DEMO":"VERIFICAR")+'</b></div>'+
      '<div><span>Expiração</span><b class="'+(five?"buy":"sell")+'">'+(five?"5 MIN":"—")+'</b></div>'+
      '<div><span>Calibração</span><b class="'+(count===8?"buy":"")+'">'+count+'/8</b></div>';
  }

  if(!el)return;
  if(!rows.length){el.innerHTML='<div class="empty">Nenhuma ponte local vinculada.</div>';return}

  el.innerHTML=rows.map(x=>{
    const active=!!x.active&&S.installation?.install_id===x.install_id;
    const last=x.last_seen_at?humanAge(Date.now()-new Date(x.last_seen_at).getTime()):"sem atividade recente";
    const platform=String(x.platform||"hezilex").toUpperCase();
    return '<div class="install install-pro '+(active?"install-active":"install-inactive")+'">'+
      '<div class="install-pro-top">'+
        '<div class="install-device-icon"><span></span></div>'+
        '<div class="install-pro-title"><div><b>'+esc(x.label||"MoedaVerde Local")+'</b><span class="install-state '+(active?"ok":"muted")+'">'+(active?"PRINCIPAL":"INATIVA")+'</span></div><small>'+esc(platform)+' · '+esc(last)+'</small></div>'+
        '<button type="button" class="install-remove" data-remove-install="'+esc(x.install_id)+'">'+(S.removeConfirm===x.install_id?"Confirmar remoção":"Remover")+'</button>'+
      '</div>'+
      '<div class="install-pro-meta">'+
        '<div><span>ID</span><code>'+esc(x.install_id)+'</code></div>'+
        '<div><span>Calibração cloud</span><b>'+(cal?("r"+cal.revision+" · "+count+"/8"):"aguardando")+'</b></div>'+
      '</div>'+
    '</div>';
  }).join("");
}
async function handleInstallationAction(e){
  const btn=e.target.closest("[data-remove-install]");if(!btn)return;
  const id=btn.dataset.removeInstall;if(!id)return;
  if(S.removeConfirm!==id){
    S.removeConfirm=id;renderInstallations();
    setTimeout(()=>{if(S.removeConfirm===id){S.removeConfirm=null;renderInstallations()}},5000);
    return;
  }
  btn.disabled=true;btn.textContent="Removendo…";
  const {error}=await sb.from("mv_installations").delete().eq("install_id",id).eq("user_id",S.session.user.id);
  S.removeConfirm=null;
  if(error){toast("Não foi possível remover",error.message,"error");await refresh();return}
  toast("Instalação removida","O vínculo antigo foi apagado. A calibração cloud foi preservada.");
  if(S.installation?.install_id===id){S.installation=null;S.status=null}
  await refresh();
}
function localDayKey(value=new Date()){
  const d=value instanceof Date?value:new Date(value);
  if(!Number.isFinite(d.getTime()))return"";
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
function performanceSummary(){
  const rows=todayTrades().filter(x=>x.settled_at||x.result).slice().sort((a,b)=>new Date(a.opened_at)-new Date(b.opened_at));
  const pnl=rows.reduce((a,x)=>a+Number(x.pnl||0),0);
  const current=Number(S.status?.balance);
  let start=Number(rows[0]?.before_balance);
  if(!Number.isFinite(start)&&Number.isFinite(current))start=current-pnl;
  const wins=rows.filter(x=>String(x.result).toUpperCase()==="WIN"||Number(x.pnl)>0).length;
  const losses=rows.filter(x=>String(x.result).toUpperCase()==="LOSS"||Number(x.pnl)<0).length;
  const draws=Math.max(0,rows.length-wins-losses);
  const decisive=wins+losses;
  const winRate=decisive?wins/decisive:null;
  const avg=rows.length?pnl/rows.length:null;
  const grossWin=rows.reduce((a,x)=>a+Math.max(0,Number(x.pnl||0)),0);
  const grossLoss=Math.abs(rows.reduce((a,x)=>a+Math.min(0,Number(x.pnl||0)),0));
  const profitFactor=grossLoss>0?grossWin/grossLoss:(grossWin>0?Infinity:null);
  const equity=[];
  if(Number.isFinite(start))equity.push(start);
  let running=Number.isFinite(start)?start:(Number.isFinite(current)?current-pnl:0);
  for(const row of rows){
    const after=Number(row.after_balance);
    running=Number.isFinite(after)?after:running+Number(row.pnl||0);
    equity.push(running);
  }
  if(!equity.length&&Number.isFinite(current))equity.push(current);
  let peak=equity[0]??0,maxDd=0;
  for(const value of equity){peak=Math.max(peak,value);maxDd=Math.max(maxDd,peak-value)}
  const ddPct=peak>0?maxDd/peak:null;
  const roi=Number.isFinite(start)&&start!==0?pnl/start:null;
  return{rows,pnl,current,start,wins,losses,draws,winRate,avg,grossWin,grossLoss,profitFactor,equity,maxDd,ddPct,roi};
}
function renderPerformance(){
  if(!$("dailyPnl"))return;
  const p=performanceSummary();
  $("dailyPnl").textContent=moneySigned(p.pnl);$("dailyPnl").className=p.pnl>0?"buy":p.pnl<0?"sell":"";
  $("dailyTrades").textContent=p.rows.length+" trade"+(p.rows.length===1?"":"s")+" hoje";
  if($("dailyWinRate"))$("dailyWinRate").textContent=p.winRate==null?"—":pct(p.winRate);
  if($("dailyRecord"))$("dailyRecord").textContent=p.wins+"W · "+p.losses+"L · "+p.draws+"D";
  if($("dailyDrawdown"))$("dailyDrawdown").textContent=p.maxDd>0?"-"+money(p.maxDd):money(0);
  if($("drawdownMeta"))$("drawdownMeta").textContent=p.ddPct==null?"sem drawdown":(p.ddPct*100).toFixed(2)+"% do pico";
  if($("bankStart"))$("bankStart").textContent=money(p.start);
  if($("bankCurrent"))$("bankCurrent").textContent=money(p.current);
  if($("bankPnl")){$("bankPnl").textContent=moneySigned(p.pnl);$("bankPnl").className=p.pnl>0?"buy":p.pnl<0?"sell":""}
  if($("bankRoi")){$("bankRoi").textContent=p.roi==null?"—":signedPct(p.roi);$("bankRoi").className=p.roi>0?"buy":p.roi<0?"sell":""}
  if($("bankRecord"))$("bankRecord").textContent=p.wins+"W · "+p.losses+"L · "+p.draws+"D";
  if($("avgPnl"))$("avgPnl").textContent=p.avg==null?"—":moneySigned(p.avg);
  if($("profitFactor"))$("profitFactor").textContent=p.profitFactor===Infinity?"∞":p.profitFactor==null?"—":p.profitFactor.toFixed(2);
  const target=Math.max(1,Number(S.settings?.daily_target||0)),stop=Math.max(1,Math.abs(Number(S.settings?.daily_stop||0)));
  const targetPct=Math.max(0,Math.min(100,p.pnl/target*100));
  const stopPct=Math.max(0,Math.min(100,-p.pnl/stop*100));
  if($("bankProgressBar"))$("bankProgressBar").style.width=targetPct.toFixed(1)+"%";
  if($("bankProgressText"))$("bankProgressText").textContent=targetPct.toFixed(0)+"% · "+money(target);
  if($("stopProgressBar"))$("stopProgressBar").style.width=stopPct.toFixed(1)+"%";
  if($("stopProgressText"))$("stopProgressText").textContent=stopPct.toFixed(0)+"% · "+money(stop);
  if($("equityCaption"))$("equityCaption").textContent=p.rows.length?(moneySigned(p.pnl)+" · "+p.rows.length+" trades"):"sem operações hoje";

  if($("simpleDemoTrades"))$("simpleDemoTrades").textContent=String(p.rows.length);
  if($("simpleDemoRecord"))$("simpleDemoRecord").textContent=p.wins+"W · "+p.losses+"L";
  if($("simpleDemoPnl")){
    $("simpleDemoPnl").textContent=moneySigned(p.pnl);
    $("simpleDemoPnl").className=p.pnl>0?"buy":p.pnl<0?"sell":"";
  }
  if($("simpleDemoExec")){
    const demoAuto=!!S.settings?.operating_enabled&&effectiveOperatingMode()==="DEMO_AUTO";
    const open=openTradeInfo();
    const armed=!!S.status?.running&&!!S.status?.is_demo&&Number(S.status?.expiry_minutes||0)===5;
    $("simpleDemoExec").textContent=open
      ?"OPERAÇÃO ABERTA"
      :demoAuto&&armed
        ?"ARMADO · AGUARDANDO SINAL"
        :demoAuto
          ?"ARMANDO"
          :"PARADO";
    $("simpleDemoExec").className=(demoAuto&&armed)?"buy":"";
  }

  drawEquityChart($("equityChart"),p.equity);
}
function drawEquityChart(canvas,values){
  if(!canvas)return;
  const dpr=Math.min(devicePixelRatio||1,1.5),w=canvas.clientWidth||520,h=Math.max(120,canvas.clientHeight||150);
  canvas.width=w*dpr;canvas.height=h*dpr;
  const x=canvas.getContext("2d");x.scale(dpr,dpr);x.clearRect(0,0,w,h);
  const pad=12;
  x.fillStyle="#07100b";x.fillRect(0,0,w,h);
  x.strokeStyle="rgba(122,157,136,.08)";x.lineWidth=1;
  for(let i=1;i<4;i++){const y=pad+(h-pad*2)*i/4;x.beginPath();x.moveTo(pad,y);x.lineTo(w-pad,y);x.stroke()}
  if(!values?.length){x.fillStyle="#5c6f64";x.font="10px system-ui";x.fillText("A curva aparecerá após a primeira operação DEMO.",16,28);return}
  if(values.length===1){x.fillStyle="#6fe99b";x.beginPath();x.arc(w/2,h/2,3,0,Math.PI*2);x.fill();return}
  const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
  const px=i=>pad+i*(w-pad*2)/(values.length-1),py=v=>pad+(hi-v)/range*(h-pad*2);
  const grad=x.createLinearGradient(0,0,0,h);grad.addColorStop(0,"rgba(88,239,145,.22)");grad.addColorStop(1,"rgba(88,239,145,0)");
  x.beginPath();values.forEach((v,i)=>i?x.lineTo(px(i),py(v)):x.moveTo(px(i),py(v)));
  x.lineTo(px(values.length-1),h-pad);x.lineTo(px(0),h-pad);x.closePath();x.fillStyle=grad;x.fill();
  x.beginPath();values.forEach((v,i)=>i?x.lineTo(px(i),py(v)):x.moveTo(px(i),py(v)));x.strokeStyle="#58ef91";x.lineWidth=1.7;x.stroke();
  x.fillStyle="#58ef91";x.beginPath();x.arc(px(values.length-1),py(values.at(-1)),3,0,Math.PI*2);x.fill();
}
function moneySigned(v){
  const n=Number(v);if(!Number.isFinite(n))return"R$ —";
  if(Math.abs(n)<.005)return money(0);
  return(n>0?"+":"-")+money(Math.abs(n));
}
function signedPct(v){
  const n=Number(v);if(!Number.isFinite(n))return"—";
  return(n>0?"+":n<0?"-":"")+(Math.abs(n)*100).toFixed(2)+"%";
}
function opportunityRows(){
  const maxAge=Math.max(120000,(Number(S.settings?.scan_interval_seconds||60)*1000)*2.5);
  if(!S.ranking.length||!S.rankingAt||Date.now()-S.rankingAt>maxAge)return[];
  return S.ranking;
}

function currentBrainDecision(){
  const current=String(S.status?.current_symbol||"");
  const ranked=opportunityRows()[0]||null;
  const recentDecision=(S.decisions||[]).find(d=>{
    const at=d?.created_at?new Date(d.created_at).getTime():0;
    return at&&Date.now()-at<Math.max(180000,(Number(S.settings?.scan_interval_seconds||60)*1000)*3);
  })||null;
  return {ranked,recentDecision,current};
}
function displayOpportunityRows(){
  const live=opportunityRows();
  if(live.length)return live;
  const preds=(S.predictions||[]).filter(p=>p?.predicted_at);
  if(!preds.length)return[];
  const latestMs=Math.max(...preds.map(p=>new Date(p.predicted_at).getTime()).filter(Number.isFinite));
  if(!Number.isFinite(latestMs))return[];
  const batch=preds.filter(p=>Math.abs(new Date(p.predicted_at).getTime()-latestMs)<=5000&&String(p.model_key)!=="kronos_small_v1");
  const bySymbol=new Map();
  for(const p of batch){
    const probRaw=Number.isFinite(Number(p.calibrated_probability))?Number(p.calibrated_probability):Number(p.confidence_score||0);
    const prob=Math.max(.5,Math.min(.999,probRaw||.5));
    const row={
      symbol:p.symbol,
      direction:String(p.direction||"—").toUpperCase(),
      prob,
      margin:Math.round(Math.abs(prob-.5)*200),
      regime:p.regime||"—",
      model:p.model_key||"—",
      displayStale:true,
      displayAt:p.predicted_at
    };
    const prev=bySymbol.get(String(p.symbol));
    if(!prev||row.prob>prev.prob)bySymbol.set(String(p.symbol),row);
  }
  return [...bySymbol.values()].sort((a,b)=>b.prob-a.prob);
}
function signalQuality(r){
  if(r?.displayStale)return {qualified:false,strong:false,label:"ÚLTIMA RODADA"};
  const prob=Number(r.prob||0),margin=Number(r.margin||0);
  const minP=Number(S.settings?.min_probability||.55),minM=Number(S.settings?.min_margin||12);
  const thresholdOk=prob>=minP&&margin>=minM;
  const qualified=r?.expertMode?!!r.expertEligible:thresholdOk;
  const strong=qualified&&prob>=Math.max(minP,.60)&&margin>=Math.max(minM,18);
  return {qualified,strong,label:strong?"EDGE CONFIRMADO":qualified?"QUALIFICADA":"ABSTAIN"};
}
function signalCard(r,index=0,compactMode=false){
  const q=signalQuality(r),direction=String(r.direction||"—").toUpperCase();
  const dClass=direction==="BUY"?"buy":direction==="SELL"?"sell":"hold";
  const arrow=direction==="BUY"?"↗":direction==="SELL"?"↘":"→";
  const prob=Math.max(0,Math.min(100,Number(r.prob||0)*100));
  const model=String(r.model||"—").replaceAll("_"," ");
  return '<div class="signal-card '+(compactMode?"compact":"")+'">'+
    '<div class="signal-rank">'+String(index+1).padStart(2,"0")+'</div>'+
    '<div class="signal-main">'+
      '<div class="signal-title"><strong>'+esc(r.symbol||"—")+'</strong><span class="signal-direction '+dClass+'">'+arrow+' '+esc(direction)+'</span></div>'+
      '<div class="signal-sub"><span>'+esc(r.regime||"—")+'</span><i></i><span>'+esc(model)+'</span></div>'+
      '<div class="signal-prob"><div><span>Convicção</span><b>'+prob.toFixed(1)+'%</b></div><div class="signal-prob-track"><i style="width:'+prob.toFixed(1)+'%"></i></div></div>'+
    '</div>'+
    '<div class="signal-side"><span class="signal-grade '+(q.strong?"strong":q.qualified?"qualified":"watch")+'">'+q.label+'</span><small>Margem</small><b>'+esc(r.margin??"—")+'</b></div>'+
  '</div>';
}
function renderPredictions(){
  const rows=displayOpportunityRows();

  if($("topOpps")){
    $("topOpps").innerHTML=rows.length
      ? '<div class="dashboard-signal-list">'+rows.slice(0,5).map((r,i)=>signalCard(r,i,true)).join("")+'</div>'
      : '<div class="empty">Aquecendo feed do Agent. O ranking volta assim que houver histórico suficiente.</div>';
  }

  if($("oppsSummary")){
    const qualified=rows.filter(r=>signalQuality(r).qualified).length;
    const buys=rows.filter(r=>String(r.direction).toUpperCase()==="BUY").length;
    const sells=rows.filter(r=>String(r.direction).toUpperCase()==="SELL").length;
    const best=rows[0];
    const staleDisplay=rows.some(r=>r.displayStale);
    $("oppsSummary").innerHTML=
      '<div><span>'+(staleDisplay?'Última rodada':'Sinais')+'</span><b>'+rows.length+'</b></div>'+
      '<div><span>Qualificados</span><b class="'+(qualified?"buy":"")+'">'+qualified+'</b></div>'+
      '<div><span>BUY / SELL</span><b>'+buys+' / '+sells+'</b></div>'+
      '<div><span>Melhor convicção</span><b>'+(best?pct(best.prob):"—")+'</b></div>';
  }

  if($("oppsHero")){
    if(!rows.length){
      $("oppsHero").innerHTML='';
    }else{
      const r=rows[0],q=signalQuality(r),direction=String(r.direction||"—").toUpperCase();
      const dClass=direction==="BUY"?"buy":direction==="SELL"?"sell":"hold";
      const arrow=direction==="BUY"?"↗":direction==="SELL"?"↘":"→";
      const prob=Math.max(0,Math.min(100,Number(r.prob||0)*100));
      $("oppsHero").innerHTML='<article class="opportunity-hero-card">'+
        '<div class="opportunity-hero-kicker"><span><i></i> #1 SINAL ANALÍTICO · NÃO É OPERAÇÃO</span><b class="'+(q.qualified?"buy":"")+'">'+q.label+'</b></div>'+
        '<div class="opportunity-hero-main"><div><small>Ativo analisado pelo scanner</small><strong>'+esc(r.symbol||"—")+'</strong></div><span class="opportunity-hero-direction '+dClass+'">'+arrow+' '+esc(direction)+'</span></div>'+
        '<div class="opportunity-hero-metrics">'+
          '<div><span>Probabilidade</span><b>'+prob.toFixed(1)+'%</b></div>'+
          '<div><span>Margem</span><b>'+esc(r.margin??"—")+'</b></div>'+
          '<div><span>Regime</span><b>'+esc(r.regime||"—")+'</b></div>'+
          '<div><span>Modelo</span><b>'+esc(String(r.model||"—").replaceAll("_"," "))+'</b></div>'+
        '</div>'+
        '<div class="opportunity-hero-bar"><i style="width:'+prob.toFixed(1)+'%"></i></div>'+
      '</article>';
    }
  }

  if($("oppsTable")){
    $("oppsTable").innerHTML=rows.length
      ? '<div class="signal-board-list">'+rows.slice(0,24).map((r,i)=>signalCard(r,i,false)).join("")+'</div>'
      : '<div class="empty">Feed aquecendo. Nenhum sinal atual será inventado enquanto faltarem candles.</div>';
  }
}

function modelBaseKey(value){
  return String(value||"").replace(/_v\d+$/i,"");
}
function modelRegistryByBase(base){
  return S.models.find(m=>modelBaseKey(m.model_key)===modelBaseKey(base))||null;
}
function currentChampionRegistry(){
  return S.models.find(m=>String(m.slot||"").toLowerCase()==="champion")||null;
}
function currentSymbolValue(){
  return String(S.status?.current_symbol||$("chartSymbol")?.value||"").trim();
}
function latestPredictionFor(modelKey,symbol=currentSymbolValue()){
  const base=modelBaseKey(modelKey);
  return S.predictions.find(p=>
    (!symbol||symbolMatchesPlatform(p.symbol,symbol))&&modelBaseKey(p.model_key)===base
  )||null;
}
function outcomeForPrediction(pred){
  if(!pred?.client_event_id)return null;
  return S.outcomes.find(o=>o.prediction_client_event_id===pred.client_event_id)||null;
}
function latestResolvedPredictionFor(modelKey,symbol=currentSymbolValue()){
  const base=modelBaseKey(modelKey);
  return S.predictions.find(p=>
    (!symbol||symbolMatchesPlatform(p.symbol,symbol))
    &&modelBaseKey(p.model_key)===base
    &&!!outcomeForPrediction(p)
  )||null;
}
function decisionForPrediction(pred,modelKey){
  if(!pred)return null;
  const base=modelBaseKey(modelKey||pred.model_key);
  const ts=new Date(pred.predicted_at).getTime();
  if(!Number.isFinite(ts))return null;
  const matches=S.decisions
    .map(d=>({d,dt:new Date(d.created_at).getTime()}))
    .filter(x=>
      symbolMatchesPlatform(x.d.symbol,pred.symbol)
      &&modelBaseKey(x.d.model_key)===base
      &&Number.isFinite(x.dt)
      &&Math.abs(x.dt-ts)<=60000
    )
    .sort((a,b)=>Math.abs(a.dt-ts)-Math.abs(b.dt-ts));
  return matches[0]?.d||null;
}
function blockReasonLabel(reason,decision=null){
  const open=decision?.risk_state?.open_trade||null;
  const decisionAt=decision?.created_at?new Date(decision.created_at).getTime():NaN;
  const openedAt=open?.openedAt?new Date(open.openedAt).getTime():NaN;
  const expiresAt=open?.expiresAt?new Date(open.expiresAt).getTime():
    (Number.isFinite(openedAt)?openedAt+Number(open?.expirySeconds||300)*1000:NaN);
  const waitingSettlement=Number.isFinite(decisionAt)&&Number.isFinite(expiresAt)&&decisionAt>=expiresAt;
  const map={
    PROBABILIDADE_BAIXA:"probabilidade abaixo do corte",
    MARGEM_BAIXA:"margem abaixo do corte",
    META_DIARIA_ATINGIDA:"meta diária atingida",
    STOP_DIARIO_ATINGIDO:"stop diário atingido",
    LIMITE_DE_TRADES:"limite diário de trades",
    LIMITE_DE_LOSSES:"limite de losses seguidos",
    OPERACAO_ABERTA:waitingSettlement?"aguardando liquidação da operação anterior":"já existe operação aberta",
    AGENT_OFFLINE:"Agent offline",
    AGENT_NAO_ARMADO:"Agent não armado",
    PROTECAO_DEMO_5M:"DEMO + 5 min não confirmados",
    ROTA_SEM_EVIDENCIA:"rota ainda sem evidência",
    KRONOS_DIVERGE:"Kronos discordou",
    KRONOS_SEM_CONFIRMACAO:"Kronos ainda sem confirmação",
    KRONOS_INDISPONIVEL:"Kronos indisponível",
    CONFIRMACAO_MANUAL_NECESSARIA:"qualificada; aguardando confirmação manual"
  };
  return String(reason||"").split(",").filter(Boolean).map(x=>map[x]||x.toLowerCase().replaceAll("_"," ")).join(" · ");
}
function todayModelRecord(base){
  const key=modelBaseKey(base);
  const full=(S.learningSummary?.model_windows||[]).find(x=>modelBaseKey(x.model_key)===key);
  if(full){
    const wins=Number(full.today_wins||0),losses=Number(full.today_losses||0);
    return{total:wins+losses,wins,losses};
  }
  // Fallback only while the full window RPC is still loading.
  const start=new Date();start.setHours(0,0,0,0);
  const rows=S.outcomes.filter(o=>modelBaseKey(o.model_key)===key&&new Date(o.resolved_at).getTime()>=start.getTime());
  return{
    total:rows.length,
    wins:rows.filter(o=>o.is_correct===true).length,
    losses:rows.filter(o=>o.is_correct===false).length
  };
}
function competitionStat(base){
  const key=modelBaseKey(base);
  const recent=S.learningSummary?.learning_state?.model_recent||{};
  if(recent[key])return recent[key];
  const row=(S.learningSummary?.by_model||[]).find(x=>modelBaseKey(x.model_key)===key);
  if(!row)return null;
  return{
    n:Number(row.resolved||0),
    wins:Number(row.correct||0),
    accuracy:Number(row.accuracy_pct||0),
    latest_resolved_at:row.latest_resolved_at||null
  };
}
function modelWindowStat(base){
  const key=modelBaseKey(base);
  const row=(S.learningSummary?.model_windows||[]).find(x=>modelBaseKey(x.model_key)===key);
  return{
    todayWins:Number(row?.today_wins||0),
    todayLosses:Number(row?.today_losses||0),
    weekWins:Number(row?.week_wins||0),
    weekLosses:Number(row?.week_losses||0),
    monthWins:Number(row?.month_wins||0),
    monthLosses:Number(row?.month_losses||0)
  };
}
function adaptiveBuckets(a){
  const f=a?.features||{};
  const r=Number(f.rsi14),e9=Number(f.ema9),e21=Number(f.ema21),vol=Number(f.volatility);
  return{
    rsi:Number.isFinite(r)?(r<=35?"oversold":r>=65?"overbought":"neutral"):"unknown",
    ema:Number.isFinite(e9)&&Number.isFinite(e21)?(e9>e21?"bullish":e9<e21?"bearish":"flat"):"unknown",
    vol:Number.isFinite(vol)?(vol<.001?"low":vol<.003?"normal":"high"):"unknown"
  };
}
function adaptiveContextFor(a,modelKey,direction){
  const rows=Array.isArray(S.learningSummary?.adaptive_contexts)?S.learningSummary.adaptive_contexts:[];
  const key=modelBaseKey(modelKey),dir=String(direction||"").toUpperCase(),reg=String(a?.regime||"UNKNOWN");
  const b=adaptiveBuckets(a);
  const matches=rows.filter(x=>
    modelBaseKey(x.model_key)===key
    &&String(x.direction||"").toUpperCase()===dir
    &&String(x.regime||"UNKNOWN")===reg
  );
  const exact=matches
    .filter(x=>x.level==="exact"
      &&symbolMatchesPlatform(x.symbol,a?.symbol)
      &&String(x.rsi_bucket||"unknown")===b.rsi
      &&String(x.ema_alignment||"unknown")===b.ema
      &&String(x.volatility_bucket||"unknown")===b.vol)
    .sort((x,y)=>Number(y.n||0)-Number(x.n||0))[0];
  if(exact)return exact;
  const broad=matches
    .filter(x=>x.level==="broad"&&symbolMatchesPlatform(x.symbol,a?.symbol))
    .sort((x,y)=>Number(y.n||0)-Number(x.n||0))[0];
  if(broad)return broad;
  return matches
    .filter(x=>x.level==="regime")
    .sort((x,y)=>Number(y.n||0)-Number(x.n||0))[0]||null;
}
function calibratedModelProbability(a,m){
  const h=modelStats()[modelBaseKey(m?.key)];
  const historyWeight=Math.min(.65,(h?.n||0)/150);
  const empirical=h?.acc??.5;
  const base=Number(m?.confidence||.5)*(1-historyWeight)+empirical*historyWeight;
  const ctx=adaptiveContextFor(a,m?.key,m?.direction);
  const adjustment=ctx?Number(ctx.probability_adjustment||0):0;
  const prob=Math.max(.05,Math.min(.95,base+(Number.isFinite(adjustment)?adjustment:0)));
  return{
    prob,
    baseProb:base,
    adjustment:Number.isFinite(adjustment)?adjustment:0,
    context:ctx,
    meta:{
      kind:"adaptive_context",
      active:!!ctx,
      level:ctx?.level||null,
      n:Number(ctx?.n||0),
      wins:Number(ctx?.wins||0),
      losses:Number(ctx?.losses||0),
      win_rate:Number(ctx?.win_rate||0),
      probability_adjustment:Number.isFinite(adjustment)?adjustment:0,
      rsi_bucket:adaptiveBuckets(a).rsi,
      ema_alignment:adaptiveBuckets(a).ema,
      volatility_bucket:adaptiveBuckets(a).vol
    }
  };
}
function predictionOperationalState(pred,registry){
  if(!pred)return{qualified:false,prob:null,raw:null,margin:null,outcome:null,decision:null,execution:"SEM PREVISÃO"};
  const prob=Number(pred.calibrated_probability??pred.confidence_score);
  const raw=Number(pred.confidence_score);
  const margin=Math.abs(Number(pred.buy_score||50)-Number(pred.sell_score||50));
  const qualified=Number.isFinite(prob)&&prob>=Number(S.settings?.min_probability??.62)&&margin>=Number(S.settings?.min_margin??12);
  const outcome=outcomeForPrediction(pred);
  const decision=decisionForPrediction(pred,registry?.model_key||pred.model_key);
  const slot=String(registry?.slot||"").toLowerCase();
  let execution=slot==="champion"?"AGUARDANDO GATE":"PREVISÃO VIRTUAL";
  if(slot==="champion"&&decision){
    if(decision.decision==="EXECUTED_DEMO")execution="EXECUTADA";
    else if(decision.decision==="EXECUTE_DEMO")execution=decision.executed_command_id?"ORDEM ENVIADA":"PREPARANDO ORDEM";
    else if(decision.decision==="EXECUTION_FAILED")execution="FALHOU";
    else if(decision.decision==="BLOCKED")execution="BLOQUEADA";
    else if(decision.decision==="WOULD_TRADE")execution="SIMULAÇÃO";
  }
  return{qualified,prob,raw,margin,outcome,decision,execution};
}
function modelWarRows(){
  const symbol=currentSymbolValue();
  return S.models.filter(m=>m.enabled!==false).map(m=>{
    const pred=latestPredictionFor(m.model_key,symbol);
    const state=predictionOperationalState(pred,m);
    const record=todayModelRecord(m.model_key);
    const comp=competitionStat(m.model_key);
    const lastResolvedPred=latestResolvedPredictionFor(m.model_key,symbol);
    const lastResolvedOutcome=outcomeForPrediction(lastResolvedPred);
    return{registry:m,pred,state,record,comp,symbol,lastResolvedPred,lastResolvedOutcome};
  }).sort((a,b)=>{
    const order={champion:0,challenger:1,shadow:2};
    return (order[String(a.registry.slot).toLowerCase()]??9)-(order[String(b.registry.slot).toLowerCase()]??9);
  });
}
function resultBadge(outcome,pred=null){
  if(outcome?.is_correct===true)return'<span class="model-result win">WIN</span>';
  if(outcome?.is_correct===false)return'<span class="model-result loss">LOSS</span>';
  if(outcome)return'<span class="model-result pending">DRAW</span>';
  const expiry=pred?.expires_at?new Date(pred.expires_at).getTime():NaN;
  if(Number.isFinite(expiry)){
    const ms=expiry-Date.now();
    if(ms>0){
      const sec=Math.ceil(ms/1000),min=Math.floor(sec/60),rem=sec%60;
      return '<span class="model-result pending">PENDENTE · '+min+':'+String(rem).padStart(2,"0")+'</span>';
    }
    return '<span class="model-result pending">RESOLVENDO…</span>';
  }
  return'<span class="model-result pending">PENDENTE</span>';
}
function renderModelWarRoom(){
  const rows=modelWarRows();
  const minProb=Number(S.settings?.min_probability??.62);
  const minMargin=Number(S.settings?.min_margin??12);
  const symbol=currentSymbolValue()||"—";
  const windowCards=S.models.filter(m=>m.enabled!==false).map(m=>{
    const w=modelWindowStat(m.model_key);
    const champ=String(m.slot||"").toLowerCase()==="champion";
    return '<div class="model-window-card '+(champ?"champion":"")+'">'+
      '<div class="model-window-name"><b>'+esc(m.name||m.model_key)+'</b><small>'+esc(m.slot||"—")+'</small></div>'+
      '<div class="model-window-period"><span>Hoje</span><b><i class="buy">'+w.todayWins+'W</i> · <i class="sell">'+w.todayLosses+'L</i></b></div>'+
      '<div class="model-window-period"><span>7d</span><b><i class="buy">'+w.weekWins+'W</i> · <i class="sell">'+w.weekLosses+'L</i></b></div>'+
      '<div class="model-window-period"><span>30d</span><b><i class="buy">'+w.monthWins+'W</i> · <i class="sell">'+w.monthLosses+'L</i></b></div>'+
    '</div>';
  }).join("");
  for(const id of ["modelWindowStats","modelWindowStatsFull"]){
    if($(id))$(id).innerHTML='<div class="model-window-strip">'+windowCards+'</div>';
  }
  const cards=rows.map(r=>{
    const m=r.registry,p=r.pred,s=r.state,champ=String(m.slot).toLowerCase()==="champion";
    const dir=String(p?.direction||"—").toUpperCase();
    const dirCls=dir==="BUY"?"buy":dir==="SELL"?"sell":"";
    const gate=s.decision?.decision==="BLOCKED"
      ?"AGUARDAR · "+blockReasonLabel(s.decision.block_reason,s.decision)
      :s.qualified?(champ?"QUALIFICADA PARA OPERAR":"QUALIFICADA · PREVISÃO VIRTUAL"):"NÃO QUALIFICADA";
    const gateCls=s.decision?.decision==="EXECUTED_DEMO"?"buy":s.qualified?"qualified":"watch";
    const compText=r.comp
      ?(Number(r.comp.wins||0)+"W / "+Math.max(0,Number(r.comp.n||0)-Number(r.comp.wins||0))+"L · "+Number(r.comp.accuracy||0).toFixed(1)+"%")
      :"começando amostra limpa";
    return '<div class="model-intent-card '+(champ?"champion":"")+'">'+
      '<div class="model-intent-head"><div><strong>'+esc(m.name||m.model_key)+'</strong><small>'+esc(symbol)+' · '+(p?.predicted_at?new Date(p.predicted_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"}):"sem previsão")+'</small></div><span class="tag">'+esc(m.slot||"—")+'</span></div>'+
      '<div class="model-intent-action"><span class="'+dirCls+'">'+dir+'</span><b>'+(Number.isFinite(s.prob)?pct(s.prob):"—")+'</b><small>probabilidade operacional</small></div>'+
      '<div class="model-intent-metrics">'+
        '<div><span>Confiança bruta</span><b>'+(Number.isFinite(s.raw)?pct(s.raw):"—")+'</b></div>'+
        '<div><span>Margem</span><b>'+(Number.isFinite(s.margin)?Math.round(s.margin):"—")+'</b></div>'+
        '<div><span>Hoje</span><b>'+r.record.wins+'W · '+r.record.losses+'L</b></div>'+
        '<div><span>Último resultado fechado</span><b>'+(r.lastResolvedOutcome?resultBadge(r.lastResolvedOutcome,r.lastResolvedPred):'<span class="model-result pending">—</span>')+'</b></div>'+
      '</div>'+
      (()=>{const rr=Array.isArray(p?.reasons)?p.reasons.find(x=>x?.kind==="adaptive_context"):null;if(!rr?.active)return '<div class="model-adaptive-note">Aprendizado contextual: coletando amostra</div>';const adj=Number(rr.probability_adjustment||0)*100;return '<div class="model-adaptive-note '+(adj>0?"buy":adj<0?"sell":"")+'">Aprendizado contextual: '+(adj>=0?"+":"")+adj.toFixed(1)+' pp · '+esc(rr.level||"contexto")+' · n='+Number(rr.n||0)+'</div>'})()+
      '<div class="model-intent-gate '+gateCls+'"><b>'+esc(gate)+'</b><small>corte '+pct(minProb)+' · margem '+minMargin+'</small></div>'+
      '<div class="model-intent-foot"><span>Execução: <b>'+esc(s.execution)+'</b></span><span>Histórico resolvido: <b>'+esc(compText)+'</b></span></div>'+
    '</div>';
  }).join("");

  for(const id of ["modelLiveBoard","modelLiveBoardFull"]){
    if($(id))$(id).innerHTML='<div class="model-intent-grid">'+cards+'</div>';
  }

  const predictions=S.predictions
    .filter(p=>(!symbol||symbolMatchesPlatform(p.symbol,symbol))&&!!outcomeForPrediction(p))
    .slice()
    .sort((a,b)=>new Date(b.predicted_at)-new Date(a.predicted_at))
    .slice(0,25);

  const tape=predictions.map(p=>{
    const reg=modelRegistryByBase(p.model_key)||{slot:p.model_slot||"—",name:p.model_key,model_key:p.model_key};
    const st=predictionOperationalState(p,reg);
    const d=st.decision;
    const slot=String(reg.slot||"").toLowerCase();
    let exec=slot==="champion"?"NÃO EXECUTADA":"VIRTUAL · AVALIADA";
    if(d?.decision==="EXECUTED_DEMO")exec="SIM · EXECUTADA";
    else if(d?.decision==="EXECUTE_DEMO")exec=d.executed_command_id?"SIM · ENVIADA":"ENVIANDO";
    else if(d?.decision==="EXECUTION_FAILED")exec="FALHOU";
    else if(d?.decision==="BLOCKED")exec="NÃO · "+blockReasonLabel(d.block_reason,d);
    const outcome=outcomeForPrediction(p);
    const q=st.qualified?"SIM":"NÃO";
    return '<div class="model-tape-row '+(slot==="champion"?"champion":"")+'">'+
      '<span class="tape-time">'+new Date(p.predicted_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})+'</span>'+
      '<div class="tape-model"><b>'+esc(reg.name||reg.model_key)+'</b><small>'+esc(reg.slot||"—")+'</small></div>'+
      '<b class="'+(p.direction==="BUY"?"buy":"sell")+'">'+esc(p.direction)+'</b>'+
      '<span>'+pct(Number((p.calibrated_probability??p.confidence_score)??0))+'</span>'+
      '<span class="'+(st.qualified?"buy":"")+'">'+q+'</span>'+
      '<span>'+esc(exec)+'</span>'+
      resultBadge(outcome,p)+
    '</div>';
  }).join("");

  const header='<div class="model-tape-head"><span>Hora</span><span>Modelo</span><span>Opinião</span><span>Prob. oper.</span><span>Qualifica?</span><span>Execução</span><span>Resultado +5m</span></div>';
  const body=tape||'<div class="empty">Aguardando previsões deste ativo.</div>';
  for(const id of ["modelDecisionTape","modelDecisionTapeFull"]){
    if($(id))$(id).innerHTML='<div class="model-tape">'+header+body+'</div>';
  }

  if($("modelWarStatus")){
    const champ=rows.find(r=>String(r.registry.slot).toLowerCase()==="champion");
    const st=champ?.state;
    const d=st?.decision;
    $("modelWarStatus").textContent=d?.decision==="EXECUTED_DEMO"
      ?"ORDEM EXECUTADA"
      :d?.decision==="EXECUTE_DEMO"
        ?"ORDEM EM CURSO"
        :d?.decision==="BLOCKED"
          ?"CHAMPION AGUARDANDO"
          :"SINCRONIZADO";
    $("modelWarStatus").className="pill "+((d?.decision==="EXECUTED_DEMO"||d?.decision==="EXECUTE_DEMO")?"ok":"");
  }
}
function championDisplayForSymbol(symbol=currentSymbolValue()){
  const reg=currentChampionRegistry();
  if(!reg)return{pred:null,decision:null,label:"—",prob:null,direction:null,blocked:true};
  const pred=latestPredictionFor(reg.model_key,symbol);
  const decision=pred?decisionForPrediction(pred,reg.model_key):null;
  const prob=decision?Number(decision.probability):Number(pred?.calibrated_probability??pred?.confidence_score);
  const direction=String(decision?.direction||pred?.direction||"").toUpperCase();
  const blocked=decision?.decision==="BLOCKED"||(!decision&&Number.isFinite(prob)&&prob<Number(S.settings?.min_probability??.62));
  const label=blocked
    ?("AGUARDAR"+(direction?" · "+direction:""))
    :(direction||"—");
  return{pred,decision,label,prob,direction,blocked};
}
async function loadLearningSummary(force=false){
  if(!S.session||S.learningLoading)return;
  if(!force&&S.learningSummary&&Date.now()-S.learningLoadedAt<20000){
    renderModels();
    renderModelWarRoom();
    return;
  }
  S.learningLoading=true;
  try{
    const [summaryRes,windowsRes,adaptiveRes,attributionRes]=await withTimeout(Promise.all([
      sb.rpc("mv_get_learning_summary"),
      sb.rpc("mv_get_model_window_stats"),
      sb.rpc("mv_get_adaptive_model_state"),
      sb.rpc("mv_get_prediction_learning_summary")
    ]),12000,"Resumo de aprendizado");
    if(summaryRes.error)throw summaryRes.error;
    if(windowsRes.error)throw windowsRes.error;
    if(adaptiveRes.error)throw adaptiveRes.error;
    if(attributionRes.error)throw attributionRes.error;
    S.learningSummary={
      ...(summaryRes.data||{}),
      model_windows:Array.isArray(windowsRes.data)?windowsRes.data:[],
      adaptive_contexts:Array.isArray(adaptiveRes.data)?adaptiveRes.data:[],
      prediction_learning:attributionRes.data||null
    };
    S.learningLoadedAt=Date.now();
    S.learningError=null;
  }catch(e){
    console.warn("loadLearningSummary",e);
    S.learningError=String(e?.message||e);
  }finally{
    S.learningLoading=false;
    renderModels();
    renderModelWarRoom();
    const resolvedTotal=Number(S.learningSummary?.resolved);
    if($("resolved")&&Number.isFinite(resolvedTotal))$("resolved").textContent=resolvedTotal;
  }
}
function learningStateHealth(summary=S.learningSummary){
  const state=summary?.learning_state||null;
  const latest=summary?.latest_resolved_at?new Date(summary.latest_resolved_at).getTime():0;
  const stateAt=state?.updated_at?new Date(state.updated_at).getTime():0;
  if(!state)return{state:"warn",label:"SEM ESTADO PERSISTENTE",detail:"O histórico está sendo coletado, mas não há estado formal de promoção carregado."};
  if(latest&&(!stateAt||latest-stateAt>10*60000)){
    return{state:"warn",label:"PERSISTÊNCIA ATRASADA",detail:"O histórico continua crescendo, mas o estado formal Champion/Challenger não acompanha as resoluções mais recentes."};
  }
  if(state.last_error)return{state:"bad",label:"ERRO NO APRENDIZADO",detail:String(state.last_error)};
  return{state:"ok",label:"SINCRONIZADO",detail:"O estado persistente acompanha o histórico resolvido."};
}

function renderModels(){
  const stats=modelStats(),summary=S.learningSummary;
  const base=S.models.length?S.models:[
    {model_key:"trend_momentum",name:"Trend Momentum",slot:"champion",version:"—"},
    {model_key:"mean_reversion",name:"Mean Reversion",slot:"challenger",version:"—"},
    {model_key:"breakout",name:"Breakout",slot:"challenger",version:"—"},
    {model_key:"ensemble",name:"Ensemble",slot:"challenger",version:"—"}
  ];
  const rows=base.map(m=>{const key=modelBaseKey(m.model_key);return{...m,stat_key:key,...(stats[key]||{})}});
  const champion=rows.find(r=>String(r.slot).toLowerCase()==="champion")||rows[0];
  const total=Number(summary?.resolved??Object.values(stats).reduce((a,x)=>a+x.n,0));
  const wins=Number(summary?.correct??Object.values(stats).reduce((a,x)=>a+x.w,0));
  const agg=Number.isFinite(Number(summary?.accuracy_pct))?Number(summary.accuracy_pct)/100:(total?wins/total:null);
  const last24=Number(summary?.resolved_24h||0),stateHealth=learningStateHealth(summary);

  if($("modelSummary")){
    $("modelSummary").innerHTML=rows.map(r=>{
      const histAcc=Number.isFinite(r.rawAcc)?r.rawAcc:(r.n?r.acc:null);
      const comp=competitionStat(r.model_key);
      const compN=Number(comp?.n||0),compWins=Number(comp?.wins||0),compAcc=Number(comp?.accuracy);
      const compLabel=compN
        ?(compWins+"W · "+Math.max(0,compN-compWins)+"L · "+(Number.isFinite(compAcc)?compAcc.toFixed(1)+"%":"—"))
        :"coletando campeonato limpo";
      const histLabel=histAcc!=null?"histórico "+pct(histAcc):"sem histórico";
      return '<div class="model model-dashboard"><div><span class="model-dot '+(String(r.slot).toLowerCase()==="champion"?"champion":"")+'"></span><b>'+esc(r.name||r.model_key)+'</b><small>'+esc(compLabel)+' · '+histLabel+'</small></div><div><span class="tag">'+esc(r.slot||"—")+'</span><div class="score">'+(compN&&Number.isFinite(compAcc)?compAcc.toFixed(1)+"%":"—")+'</div></div></div>';
    }).join("");
  }
  if($("modelPageSummary")){
    $("modelPageSummary").innerHTML=
      '<div><span>Resultados totais</span><b>'+total+'</b></div>'+
      '<div><span>Últimas 24h</span><b>'+last24+'</b></div>'+
      '<div><span>Acerto agregado</span><b>'+(agg==null?"—":pct(agg))+'</b></div>'+
      '<div><span>Champion registrado</span><b>'+esc(champion?.name||champion?.model_key||"—")+'</b></div>';
  }
  if($("modelHero")){
    const n=Number(champion?.n||0),rawAcc=Number.isFinite(champion?.rawAcc)?Number(champion.rawAcc):null,smoothAcc=n?Number(champion.acc||0):null;
    const maturity=n>=500?"AMOSTRA ROBUSTA":n>=100?"AMOSTRA FORTE":n>=30?"AMOSTRA EM FORMAÇÃO":"COLETANDO EVIDÊNCIA";
    const maturityClass=n>=100?"strong":n>=30?"qualified":"watch";
    $("modelHero").innerHTML='<article class="model-champion-card">'+
      '<div class="model-champion-top"><span><i></i> CHAMPION REGISTRADO</span><b class="signal-grade '+maturityClass+'">'+maturity+'</b></div>'+
      '<div class="model-champion-main"><div><small>Modelo atualmente marcado como Champion no registro</small><strong>'+esc(champion?.name||champion?.model_key||"—")+'</strong></div><div class="model-champion-score"><span>Acerto histórico</span><b>'+(rawAcc==null?(smoothAcc==null?"—":pct(smoothAcc)):pct(rawAcc))+'</b></div></div>'+
      '<div class="model-champion-meta"><span>'+n+' resultados resolvidos</span><i></i><span>slot '+esc(champion?.slot||"—")+'</span><i></i><span>versão '+esc(champion?.version||"—")+'</span></div>'+
      '<div class="learning-persistence '+stateHealth.state+'"><b>'+esc(stateHealth.label)+'</b><span>'+esc(stateHealth.detail)+'</span></div>'+
    '</article>';
  }
  if($("modelsTable")){
    $("modelsTable").innerHTML='<div class="model-card-list">'+rows.map((r,i)=>{
      const n=Number(r.n||0),rawAcc=Number.isFinite(r.rawAcc)?Number(r.rawAcc):null,sample=Math.min(100,n/500*100),champ=String(r.slot).toLowerCase()==="champion";
      const comp=competitionStat(r.model_key),compN=Number(comp?.n||0),compWins=Number(comp?.wins||0),compAcc=Number(comp?.accuracy);
      return '<div class="model-card '+(champ?"champion":"")+'"><div class="model-card-head"><div><span class="model-card-index">'+String(i+1).padStart(2,"0")+'</span><strong>'+esc(r.name||r.model_key)+'</strong></div><span class="tag">'+esc(r.slot||"—")+'</span></div><div class="model-card-metrics"><div><span>Campeonato limpo</span><b>'+compN+' sinais</b></div><div><span>Placar atual</span><b>'+(compN?(compWins+"W · "+Math.max(0,compN-compWins)+"L · "+(Number.isFinite(compAcc)?compAcc.toFixed(1)+"%":"—")):"coletando")+'</b></div><div><span>Histórico total</span><b>'+n+'</b></div><div><span>Acerto histórico</span><b>'+(rawAcc==null?"—":pct(rawAcc))+'</b></div></div><div class="model-sample"><div><span>Progresso para amostra mínima de promoção</span><b>'+Math.min(100,Math.round(compN/75*100))+'%</b></div><div class="model-sample-track"><i style="width:'+Math.min(100,compN/75*100).toFixed(1)+'%"></i></div></div></div>';
    }).join("")+'</div>';
  }
  if($("modelStats")){
    const withData=rows.filter(r=>Number(r.n||0)>0),leader=withData.slice().sort((a,b)=>Number(b.rawAcc??b.acc??0)-Number(a.rawAcc??a.acc??0))[0];
    const persistent=summary?.learning_state||{},persistentCount=Number(persistent.resolved_count||0),latest=summary?.latest_resolved_at?new Date(summary.latest_resolved_at).getTime():0;
    $("modelStats").innerHTML='<div class="learning-health"><div class="learning-kpi"><span>Evidência acumulada</span><strong>'+total+'</strong><small>todo o histórico resolvido no banco</small></div><div class="learning-stat-grid">'+
      '<div><span>Modelos com dados</span><b>'+withData.length+' / '+rows.length+'</b></div>'+
      '<div><span>Melhor histórico</span><b>'+esc(leader?.name||leader?.model_key||"—")+'</b></div>'+
      '<div><span>Acerto agregado</span><b>'+(agg==null?"—":pct(agg))+'</b></div>'+
      '<div><span>Resolvidos em 24h</span><b>'+last24+'</b></div>'+
      '<div><span>Estado persistente</span><b class="'+(stateHealth.state==="ok"?"buy":stateHealth.state==="bad"?"sell":"")+'">'+persistentCount+'</b></div>'+
      '<div><span>Última resolução</span><b>'+(latest?humanAge(Date.now()-latest):"—")+'</b></div></div>'+
      (S.learningError?'<div class="learning-persistence bad"><b>FALHA AO LER HISTÓRICO TOTAL</b><span>'+esc(S.learningError)+'</span></div>':'')+
      '<div class="learning-disclaimer"><i></i><p>Acurácia histórica é evidência de laboratório, não garantia de resultado futuro.</p></div></div>';
  }
  if($("modelSymbolStats")){
    const symbols=Array.isArray(summary?.by_symbol)?summary.by_symbol:[];
    $("modelSymbolStats").innerHTML=symbols.length?'<div class="learning-symbol-list">'+symbols.map((s,i)=>{
      const acc=Number(s.accuracy_pct),n=Number(s.resolved||0),cls=Number.isFinite(acc)&&acc>=55?"strong":Number.isFinite(acc)&&acc>=50?"qualified":"watch";
      return '<div class="learning-symbol-row"><span class="learning-symbol-rank">'+String(i+1).padStart(2,"0")+'</span><strong>'+esc(s.symbol||"—")+'</strong><div><span>Resultados</span><b>'+n+'</b></div><div><span>Acertos / erros</span><b>'+Number(s.correct||0)+' / '+Number(s.wrong||0)+'</b></div><span class="signal-grade '+cls+'">'+(Number.isFinite(acc)?acc.toFixed(2)+"%":"—")+'</span></div>';
    }).join("")+'</div>':'<div class="empty">'+(S.learningLoading?"Carregando histórico completo…":"Ainda não há resultados resolvidos por ativo.")+'</div>';
  }  renderModelWarRoom();
}

function modelStats(){
  const o={};
  if(Array.isArray(S.learningSummary?.by_model)&&S.learningSummary.by_model.length){
    for(const row of S.learningSummary.by_model){
      const k=modelBaseKey(row.model_key),n=Number(row.resolved||0),w=Number(row.correct||0);
      o[k]={n,w,acc:(w+8)/(n+16),rawAcc:Number.isFinite(Number(row.accuracy_pct))?Number(row.accuracy_pct)/100:null,wrong:Number(row.wrong||0),latest:row.latest_resolved_at||null};
    }
    return o;
  }
  for(const x of S.outcomes){
    const k=modelBaseKey(x.model_key);o[k]??={n:0,w:0,acc:0,rawAcc:null,wrong:0};o[k].n++;if(x.is_correct)o[k].w++;else if(x.is_correct===false)o[k].wrong++;
  }
  for(const x of Object.values(o)){x.acc=(x.w+8)/(x.n+16);x.rawAcc=x.n?x.w/x.n:null}
  return o;
}
function renderJournal(){
  const rows=S.trades.slice(0,80);
  const settled=rows.filter(r=>r.settled_at||r.result);
  const wins=settled.filter(r=>String(r.result).toUpperCase()==="WIN"||Number(r.pnl)>0).length;
  const losses=settled.filter(r=>String(r.result).toUpperCase()==="LOSS"||Number(r.pnl)<0).length;
  const draws=Math.max(0,settled.length-wins-losses);
  const pnl=settled.reduce((a,r)=>a+Number(r.pnl||0),0);

  if($("journalSummary")){
    $("journalSummary").innerHTML=
      '<div><span>Operações</span><b>'+rows.length+'</b></div>'+
      '<div><span>W / L / D</span><b>'+wins+' / '+losses+' / '+draws+'</b></div>'+
      '<div><span>P/L acumulado</span><b class="'+(pnl>0?"buy":pnl<0?"sell":"")+'">'+moneySigned(pnl)+'</b></div>'+
      '<div><span>Abertas</span><b>'+rows.filter(r=>!r.settled_at&&!r.result).length+'</b></div>';
  }

  if(!$("journalTable"))return;
  if(!rows.length){
    $("journalTable").innerHTML='<div class="empty">Nenhuma operação DEMO registrada ainda.</div>';
    return;
  }

  $("journalTable").innerHTML='<div class="journal-timeline">'+rows.map(r=>{
    const result=String(r.result||"ABERTA").toUpperCase();
    const resultClass=result==="WIN"?"win":result==="LOSS"?"loss":result==="DRAW"?"draw":"open";
    const source=String(r.metadata?.command_payload?.source||r.metadata?.source||"DEMO");
    const origin=source.includes("manual")?"TESTE MANUAL":source.includes("operate")?"MODO OPERAR":"DEMO";
    const pnlValue=Number(r.pnl);
    const balance=r.after_balance!=null
      ? money(r.before_balance)+" → "+money(r.after_balance)
      : r.before_balance!=null?money(r.before_balance)+" → aguardando":"—";
    return '<article class="journal-entry">'+
      '<div class="journal-rail"><i class="'+resultClass+'"></i></div>'+
      '<div class="journal-entry-body">'+
        '<div class="journal-entry-head"><div><span>'+new Date(r.opened_at).toLocaleString("pt-BR")+'</span><strong>'+esc(r.symbol||"—")+' · '+esc(String(r.direction||"—").toUpperCase())+'</strong></div><span class="journal-result '+resultClass+'">'+esc(result)+'</span></div>'+
        '<div class="journal-entry-grid">'+
          '<div><span>Stake</span><b>'+(r.stake!=null?money(r.stake):"—")+'</b></div>'+
          '<div><span>P/L</span><b class="'+(pnlValue>0?"buy":pnlValue<0?"sell":"")+'">'+moneySigned(r.pnl)+'</b></div>'+
          '<div><span>Saldo</span><b>'+esc(balance)+'</b></div>'+
          '<div><span>Origem</span><b>'+esc(origin)+'</b></div>'+
        '</div>'+
      '</div>'+
    '</article>';
  }).join("")+'</div>';
}
function fillChartSymbols(){
  const el=$("chartSymbol"),agentEl=$("agentAssetSymbol"),cur=el?.value||"",agentCur=agentEl?.value||"";
  const syms=[...new Set([...(S.settings?.symbols||[]),...S.predictions.map(x=>x.symbol)])];
  const html=syms.map(s=>`<option>${esc(s)}</option>`).join("");
  if(el){el.innerHTML=html;if(syms.includes(cur))el.value=cur}
  if(agentEl){
    const live=(S.status?.metadata?.availableSymbols||[]).map(x=>String(x).toUpperCase()).filter(Boolean);
    const operable=live.length?[...new Set(live)]:syms;
    agentEl.innerHTML=operable.map(s=>`<option>${esc(s)}</option>`).join("");
    if(operable.includes(agentCur))agentEl.value=agentCur;
    else if(operable.length)agentEl.value=operable[0];
  }
}
async function drawChart(force=false,healthOnly=false){
  if(!$("page-dashboard")?.classList.contains("active"))return;

  // Follow the asset actually open in Hezilex, but always resolve it to the
  // canonical chart symbol first. The platform can expose a generic BITCOIN /
  // ETHEREUM watchlist row alongside the real BTC/USD / ETH/USD market feed.
  // Those generic rows can contain payout values (e.g. 291.20) rather than
  // market prices, so they must never be preferred for chart candles.
  const chartEl=$("chartSymbol");
  const activePlatformSymbol=String(S.status?.current_symbol||S.status?.metadata?.marketFeed?.symbol||"").trim();
  let requested=chartEl?.value||"";
  if(chartEl&&activePlatformSymbol){
    const opt=[...chartEl.options].find(o=>symbolMatchesPlatform(o.value,activePlatformSymbol));
    if(opt){
      chartEl.value=opt.value;
      requested=opt.value;
    }
  }
  if(!requested)requested=String(S.settings?.symbols?.[0]||"").trim();
  if(!requested)return;

  const hf=hezilexMarketFeed(requested);
  const symbol=requested;

  let raw=null,observedAt=null,source="SNAPSHOT SUPABASE",currentPrice=null,direct=false,fetchedAt=null,errorText="";
  if(hf&&symbolMatchesPlatform(symbol,hf.symbol)&&hf.candles.length){
    raw=hf.candles.slice(-120);
    observedAt=hf.observedAt;
    source="HEZILEX · LOCAL";
    currentPrice=hf.price;
    direct=true;
    fetchedAt=hf.observedAt||Date.now();
  }else{
    const cached=S.chartCache.get(symbol);
    if(cached&&Date.now()-cached.at<6*60000){
      ({raw,observedAt,source,currentPrice,direct,fetchedAt}=cached);
    }
    if(!raw){
      const {data}=await sb.from("lab_market_snapshots")
        .select("candles,observed_at,market_source,current_price")
        .eq("symbol",symbol).order("observed_at",{ascending:false}).limit(1).maybeSingle();
      raw=(data?.candles||[]).slice(-180).map(x=>({...x,closed:Number(x.ts)+60000<=Date.now()-1500}));
      observedAt=data?.observed_at?new Date(data.observed_at).getTime():null;
      source=String(data?.market_source||"").toLowerCase()==="hezilex_dom"?"HEZILEX · SNAPSHOT":"SNAPSHOT SALVO";
      currentPrice=Number(data?.current_price||raw.at(-1)?.c);
      direct=false;fetchedAt=Date.now();
    }
  }

  const quality=candleQuality(raw||[]);
  if(quality.lastClosedTs)S.lastMarketAt=quality.lastClosedTs;
  S.marketAudit={symbol,source,direct,fetchedAt,observedAt,quality,error:errorText};

  const candles=S.chartTf===5?aggregateCandles(raw||[],5):(raw||[]).slice(-95);
  const championView=championDisplayForSymbol(symbol);
  const pred=championView.pred;
  drawCandles($("chart"),candles,{prediction:pred,openTrade:openTradeInfo()});

  const ageLabel=quality.lastClosedTs?humanAge(Date.now()-quality.lastClosedTs):"sem candle fechado";
  $("chartMeta").textContent=(source||"MARKET DATA")+" · OHLC 1m · último fechado "+ageLabel;
  $("chartPrice").textContent=Number.isFinite(currentPrice)?formatPrice(currentPrice):"—";
  $("chartSignal").textContent=championView.label+(Number.isFinite(championView.prob)?" · "+pct(championView.prob):"");
  $("chartSignal").className=!championView.blocked&&championView.direction==="BUY"?"signal-buy":!championView.blocked&&championView.direction==="SELL"?"signal-sell":"";
  if($("chartSource"))$("chartSource").textContent=direct?"Hezilex · Agent":"Snapshot salvo";
  if($("chartClosedAt"))$("chartClosedAt").textContent=quality.lastClosedTs?new Date(quality.lastClosedTs).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"}):"—";
  if($("chartQuality")){$("chartQuality").textContent=quality.count?(quality.score+"%"):"—";$("chartQuality").className=quality.score>=90?"buy":quality.score>=70?"":"sell"}
  if($("chartSync"))$("chartSync").textContent=direct?"Feed e execução na mesma Hezilex":"Snapshot salvo";
  if($("chartDataWarning")){
    const gap=quality.missingBars?quality.missingBars+" candle(s) de 1m ausente(s).":"Sequência de 1m sem lacunas detectadas.";
    $("chartDataWarning").textContent=gap+" Feed capturado localmente da Hezilex pelo Agent.";
  }
  renderHealth();
}
function humanAge(ms){
  if(!Number.isFinite(ms)||ms<0)return"agora";
  const s=Math.floor(ms/1000);
  if(s<10)return"agora";
  if(s<60)return"há "+s+"s";
  const m=Math.floor(s/60);
  if(m<60)return"há "+m+" min";
  const h=Math.floor(m/60);
  return"há "+h+"h";
}
function aggregateCandles(rows,minutes=5){
  const ms=minutes*60000,out=[],groups=new Map(),now=Date.now();
  for(const r of rows){
    const key=Math.floor(Number(r.ts)/ms)*ms;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  for(const [ts,g] of groups){
    g.sort((a,b)=>a.ts-b.ts);
    out.push({ts,o:+g[0].o,h:Math.max(...g.map(x=>+x.h)),l:Math.min(...g.map(x=>+x.l)),c:+g.at(-1).c,closed:ts+ms<=now-1500});
  }
  return out.sort((a,b)=>a.ts-b.ts).slice(-90);
}
function formatPrice(v){const n=Number(v);if(!Number.isFinite(n))return"—";return n>=1000?n.toLocaleString("pt-BR",{maximumFractionDigits:2}):n.toLocaleString("pt-BR",{minimumFractionDigits:n<10?4:2,maximumFractionDigits:n<10?5:3})}
function drawCandles(canvas,c,overlay={}){
  if(!canvas)return;
  const dpr=Math.min(devicePixelRatio||1,1.7),w=canvas.clientWidth||980,h=Math.max(350,canvas.clientHeight||430);
  canvas.width=w*dpr;canvas.height=h*dpr;
  const x=canvas.getContext("2d");x.scale(dpr,dpr);x.clearRect(0,0,w,h);x.fillStyle="#050a07";x.fillRect(0,0,w,h);
  if(!c.length){x.fillStyle="#789086";x.font="11px system-ui";x.fillText("Sem candles de mercado para este ativo.",22,34);return}
  const left=16,right=78,top=24,bottom=34,plotW=w-left-right,plotH=h-top-bottom;
  const hi=Math.max(...c.map(v=>+v.h)),lo=Math.min(...c.map(v=>+v.l)),range=hi-lo||1;
  const ys=v=>top+(hi-v)/range*plotH,step=plotW/c.length;
  const firstTs=c[0].ts,lastTs=c.at(-1).ts+(S.chartTf===5?300000:60000);
  const xs=ts=>left+(Number(ts)-firstTs)/Math.max(1,lastTs-firstTs)*plotW;

  x.font="9px ui-monospace,monospace";x.textBaseline="middle";
  for(let i=0;i<=5;i++){
    const y=top+i*plotH/5,price=hi-i*range/5;
    x.strokeStyle="rgba(122,157,136,.095)";x.lineWidth=1;x.beginPath();x.moveTo(left,y);x.lineTo(w-right,y);x.stroke();
    x.fillStyle="#596b61";x.fillText(formatPrice(price),w-right+8,y);
  }
  for(let i=0;i<=5;i++){const xx=left+i*plotW/5;x.strokeStyle="rgba(122,157,136,.045)";x.beginPath();x.moveTo(xx,top);x.lineTo(xx,h-bottom);x.stroke()}

  c.forEach((v,i)=>{
    const cx=left+(i+.5)*step,up=+v.c>=+v.o,col=up?"#4ee68a":"#ff7080",forming=v.closed===false;
    x.globalAlpha=forming?.55:1;
    x.strokeStyle=col;x.fillStyle=col;x.lineWidth=1;x.beginPath();x.moveTo(cx,ys(+v.h));x.lineTo(cx,ys(+v.l));x.stroke();
    const y=Math.min(ys(+v.o),ys(+v.c)),bh=Math.max(1.5,Math.abs(ys(+v.o)-ys(+v.c))),bw=Math.max(2,Math.min(step*.58,13));
    if(forming){x.strokeRect(cx-bw/2,y,bw,bh)}else{x.fillRect(cx-bw/2,y,bw,bh)}
    x.globalAlpha=1;
  });

  const pred=overlay.prediction;
  if(pred&&Number.isFinite(Number(pred.entry_price))){
    const px=Math.max(left,Math.min(w-right,xs(new Date(pred.predicted_at).getTime())));
    const py=ys(Number(pred.entry_price));
    const buy=String(pred.direction).toUpperCase()==="BUY";
    x.fillStyle=buy?"#58ef91":"#ff7181";x.beginPath();
    if(buy){x.moveTo(px,py-9);x.lineTo(px-6,py+2);x.lineTo(px+6,py+2)}
    else{x.moveTo(px,py+9);x.lineTo(px-6,py-2);x.lineTo(px+6,py-2)}
    x.closePath();x.fill();
    x.font="bold 8px system-ui";x.fillText(String(pred.direction).toUpperCase(),Math.min(w-right-34,px+8),py);
    const exp=new Date(pred.expires_at).getTime();
    if(Number.isFinite(exp)){
      const ex=Math.max(left,Math.min(w-right,xs(exp)));
      x.setLineDash([3,5]);x.strokeStyle="rgba(234,203,114,.45)";x.beginPath();x.moveTo(ex,top);x.lineTo(ex,h-bottom);x.stroke();x.setLineDash([]);
    }
  }

  const last=c.at(-1),lastY=ys(+last.c);
  x.setLineDash([4,4]);x.strokeStyle="rgba(113,229,210,.42)";x.beginPath();x.moveTo(left,lastY);x.lineTo(w-right,lastY);x.stroke();x.setLineDash([]);
  x.fillStyle="#71e5d2";x.fillRect(w-right+3,lastY-9,right-7,18);x.fillStyle="#04100b";x.font="bold 9px ui-monospace,monospace";x.fillText(formatPrice(last.c),w-right+8,lastY);
  x.fillStyle="#596b61";x.font="9px system-ui";
  [0,.25,.5,.75,1].forEach(fr=>{const idx=Math.min(c.length-1,Math.floor((c.length-1)*fr)),v=c[idx],xx=left+(idx+.5)*step;x.fillText(new Date(v.ts).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),Math.max(left,Math.min(w-right-34,xx-16)),h-14)});
}
async function startCentral(send=true){
  const already=localStorage.getItem("mv_running")==="1";
  if(already&&send)return;
  localStorage.setItem("mv_running","1");
  if(!already)pushActivity("central","Aprendizado iniciado","O robô começou a analisar o mercado automaticamente.","ok");
  if(!S.timer)schedule(already?1000:350);
  if(send)toast("Aprendizado ativo","O robô vai analisar e registrar resultados automaticamente.","success");
  render();
}
async function stopCentral(){
  localStorage.setItem("mv_running","0");clearTimeout(S.timer);S.timer=null;S.nextScanAt=null;
  pushActivity("central","Aprendizado pausado","Novas análises foram pausadas.","warn");
  toast("Central pausada","Nenhuma nova análise automática será iniciada.","warn");render();
}
let demoAutoArmBusy=false;
let demoAutoArmLastAt=0;
async function ensurePersistentDemoAutoArmed(){
  if(demoAutoArmBusy)return;
  if(!S.settings?.operating_enabled||effectiveOperatingMode()!=="DEMO_AUTO")return;
  if(!agentOnline()||S.status?.running)return;
  if(!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5)return;
  if(Date.now()-demoAutoArmLastAt<15000)return;
  demoAutoArmBusy=true;
  demoAutoArmLastAt=Date.now();
  try{
    const {error}=await sendCommand("START_DEMO");
    if(error)throw error;
    pushActivity("central","Agent DEMO armando","DEMO AUTO ativo · aguardando confirmação.","ok");
    setTimeout(()=>healthRefresh(false),1400);
  }catch(e){
    console.warn("auto-arm DEMO",e);
  }finally{
    demoAutoArmBusy=false;
  }
}

async function armAgent(){
  await ensureActiveInstallation();await healthRefresh(false);
  if(!S.installation){toast("Agent não disponível","O vínculo ainda não carregou. Aguarde um instante.","error");return}
  if(!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5){
    toast("Proteção ativa","Para armar, a Hezilex precisa estar em Conta DEMO e 5 minutos.","error");return;
  }
  const {error}=await sendCommand("START_DEMO");
  if(error){toast("Não foi possível armar",error.message||String(error),"error");return}
  pushActivity("central","Agent DEMO solicitado","Comando START_DEMO enviado. Aguardando confirmação do Agent.","ok");
  toast("Comando enviado","Aguardando o Agent confirmar ARMADO.","success");
  setTimeout(()=>healthRefresh(true),1200);
}
async function disarmAgent(){
  await ensureActiveInstallation();
  if(!S.installation){toast("Agent não disponível","O vínculo ainda não carregou. Aguarde um instante.","error");return}
  const {error}=await sendCommand("STOP_DEMO");
  if(error){toast("Não foi possível desarmar",error.message||String(error),"error");return}
  pushActivity("central","Desarme solicitado","Comando STOP_DEMO enviado ao Agent.","warn");
  toast("Comando enviado","Aguardando o Agent confirmar PARADO.","warn");
  setTimeout(()=>healthRefresh(true),1200);
}
async function switchAgentAsset(){
  await ensureActiveInstallation();await healthRefresh(false);
  if(!S.installation){toast("Agent não disponível","O vínculo ainda não carregou. Aguarde um instante.","error");return}
  if(S.status?.running){toast("Desarme primeiro","A troca de ativo de teste só é liberada com o Agent PARADO.","error");return}
  if(!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5){
    toast("Proteção ativa","Para trocar o ativo, a Hezilex precisa estar em Conta DEMO e 5 minutos.","error");return;
  }
  const symbol=$("agentAssetSymbol")?.value||"";
  if(!symbol){toast("Escolha um ativo","Selecione um ativo para o teste.","error");return}
  if(symbolMatchesPlatform(symbol,S.status?.current_symbol)){
    toast("Ativo já selecionado",symbol+" já está aberto na Hezilex.","success");return;
  }
  const {error}=await sendCommand("SWITCH_ASSET",{symbol});
  if(error){toast("Não foi possível trocar",error.message||String(error),"error");return}
  pushActivity("central","Troca de ativo solicitada","SWITCH_ASSET → "+symbol+". Nenhuma ordem de trade será enviada.","ok");
  toast("Comando enviado","Aguardando a Hezilex mudar para "+symbol+".","success");
  setTimeout(()=>healthRefresh(true),1200);
}
function schedule(ms){
  clearTimeout(S.timer);
  if(localStorage.getItem("mv_running")==="1"){S.nextScanAt=Date.now()+ms;S.timer=setTimeout(()=>scan(false),ms)}
}
function hezilexMarketFeed(requestedSymbol=null){
  const metadata=S.status?.metadata||{};
  const feeds=metadata.marketFeeds||{};
  const requested=String(requestedSymbol||"").trim();
  let feed=null;

  if(requested){
    const key=Object.keys(feeds).find(k=>compact(k)===compact(requested));
    if(key)feed=feeds[key];
    if(!feed&&compact(metadata.marketFeed?.symbol)===compact(requested))feed=metadata.marketFeed;
  }else{
    feed=metadata.marketFeed;
  }

  if(!feed||String(feed.provider||"").toLowerCase()!=="hezilex_dom")return null;
  const symbol=String(feed.symbol||requested||S.status?.current_symbol||"").trim();
  const livePrice=Number(feed.price);
  const compactSymbol=compact(symbol);
  const tolerance=(compactSymbol.includes("BTC")||compactSymbol.includes("ETH"))?.20:
    (compactSymbol.includes("XAU")||compactSymbol.includes("XAG"))?.10:.05;
  const rows=(Array.isArray(feed.candles)?feed.candles:[])
    .map(x=>({
      ts:Number(x.ts),
      o:Number(x.o),
      h:Number(x.h),
      l:Number(x.l),
      c:Number(x.c),
      samples:Number(x.samples||0),
      closed:Number(x.ts)+60000<=Date.now()-1200
    }))
    .filter(x=>{
      if(!Number.isFinite(x.ts)||![x.o,x.h,x.l,x.c].every(Number.isFinite))return false;
      if(!Number.isFinite(livePrice)||livePrice<=0)return true;
      return [x.o,x.h,x.l,x.c].every(v=>Math.abs(v-livePrice)/livePrice<=tolerance);
    })
    .sort((a,b)=>a.ts-b.ts);
  const closed=rows.filter(x=>x.closed);
  const tail=closed.slice(-6);
  const frozen=tail.length>=6 && tail.every(x=>{
    const sameC=Math.abs(x.c-tail[0].c)<1e-12;
    const flat=Math.abs(x.h-x.l)<1e-12 && Math.abs(x.o-x.c)<1e-12;
    return sameC&&flat&&x.samples>=3;
  });
  return {
    symbol,
    price:livePrice,
    observedAt:feed.observed_at?new Date(feed.observed_at).getTime():null,
    source:String(feed.price_source||"hezilex_dom"),
    candles:rows,
    closed,
    frozen,
    readyBase:closed.length>=21,
    readyKronos:closed.length>=40
  };
}
function availableHezilexFeedSymbols(){
  const metadata=S.status?.metadata||{};
  const configured=(S.settings?.symbols||[]).map(String);
  const available=(metadata.availableSymbols||[]).map(String);
  const keys=Object.keys(metadata.marketFeeds||{});
  const universe=configured.filter(s=>
    (!available.length||available.some(a=>compact(a)===compact(s))) &&
    keys.some(k=>compact(k)===compact(s))
  );
  const current=String(metadata.marketFeed?.symbol||S.status?.current_symbol||"").trim();
  if(current&&!universe.some(s=>compact(s)===compact(current)))universe.unshift(current);
  return [...new Set(universe.map(s=>String(s).toUpperCase()))];
}

function calibratedSignalFor(a,modelKey){
  const m=a?.models?.find(x=>modelBaseKey(x.key)===modelBaseKey(modelKey));
  if(!m)return null;
  const learned=calibratedModelProbability(a,m);
  return {
    ...m,
    prob:learned.prob,
    baseProb:learned.baseProb,
    adaptiveAdjustment:learned.adjustment,
    adaptiveContext:learned.context,
    adaptiveMeta:learned.meta
  };
}
function expertSpecialistFor(a){
  if(!a)return null;
  if(a.regime==="RANGE")return calibratedSignalFor(a,"mean_reversion");
  if(a.regime==="TREND_UP"||a.regime==="TREND_DOWN")return calibratedSignalFor(a,"trend_momentum");
  if(a.regime==="HIGH_VOL")return calibratedSignalFor(a,"breakout");
  return calibratedSignalFor(a,"ensemble");
}
function expertPreRank(analyses){
  return analyses.map(a=>{
    const specialist=expertSpecialistFor(a);
    if(!specialist)return null;
    const proven=a.regime==="RANGE"&&modelBaseKey(specialist.key)==="mean_reversion";
    const score=(specialist.prob-.5)*100+specialist.margin/200+(proven?4:-8);
    return{
      analysis:a,
      symbol:a.symbol,
      direction:specialist.direction,
      prob:specialist.prob,
      margin:specialist.margin,
      regime:a.regime,
      model:specialist.key,
      modelName:specialist.name,
      specialist,
      provenRoute:proven,
      score,
      price:a.price,
      candles:a.candles,
      rankedAt:Date.now(),
      expertMode:true,
      expertEligible:false,
      expertReasons:proven?[]:["ROTA_SEM_EVIDENCIA"],
      kronosConfirmed:false
    };
  }).filter(Boolean).sort((a,b)=>b.score-a.score);
}

async function scan(manual=false){
  if(S.engineBusy){
    const busyAge=S.engineBusySince?Date.now()-S.engineBusySince:0;
    if(busyAge>60000){
      console.warn("scanner watchdog recovered stale busy state",busyAge);
      S.engineBusy=false;
      S.engineBusySince=0;
      pushActivity("error","Scanner recuperado","Uma análise anterior ficou presa e foi liberada automaticamente.","warn");
    }else{
      if(manual)toast("Análise em andamento","O Expert Router já está processando uma rodada.","warn");
      return;
    }
  }

  S.engineBusy=true;
  S.engineBusySince=Date.now();
  S.feedState={kind:"checking",message:"Comparando ativos",retryAt:null};
  pushActivity("scan","Expert Router","Comparando ativos, regimes e especialistas…","ok");
  renderActivity();
  renderControlState();
  if(manual)toast("Análise iniciada","Comparando os ativos disponíveis na Hezilex.","success");

  let rateLimited=false;
  let maxRetryMs=0;

  if(S.settings?.operating_enabled){
    S.lastDecisionNote={at:Date.now(),title:"EXPERT ROUTER",text:"Procurando edge real. ABSTAIN é permitido.",state:"ok"};
    renderOperatingMode();
  }

  try{
    if(!S.installation)await withTimeout(resolveLiveInstallation(true),8000,"Validação do Agent");
    if(!S.installation)throw new Error("Agent vinculado não foi encontrado.");

    const api=localStorage.getItem("mv_td_key");
    const all=(S.settings.symbols||[]).map(s=>String(s).toUpperCase());
    const feedSymbols=availableHezilexFeedSymbols();
    const available=(S.status?.metadata?.availableSymbols||[]).map(s=>String(s).toUpperCase());

    let universe=feedSymbols.length
      ?feedSymbols
      :(available.length?all.filter(s=>available.some(a=>compact(a)===compact(s))):all);
    if(!universe.length)throw new Error("Nenhum ativo disponível para o Expert Router.");

    const maxAssets=Math.max(1,Math.min(Number(S.settings?.assets_per_round||universe.length),universe.length));
    const batch=universe.slice(0,maxAssets);
    S.lastScanBatch=[...batch];
    S.lastScanAt=Date.now();
    pushActivity("scan","Comparando "+batch.length+" ativo(s)",batch.join(" · "),"ok");
    renderActivity();

    const analyses=[];
    const failures=[];

    for(const symbol of batch){
      try{
        const hf=hezilexMarketFeed(symbol);
        let candles,marketSource,currentPrice,fetchedAt;

        if(hf){
          if(hf.frozen){
            throw Object.assign(new Error("feed Hezilex congelado"),{code:"HEZILEX_FROZEN"});
          }
          if(!hf.readyBase){
            const have=hf.closed.length;
            if(api){
              try{
                candles=await withTimeout(fetchCandles(api,symbol),12000,"Fallback "+symbol);
                marketSource="twelvedata_warmup";
                currentPrice=Number.isFinite(hf.price)?hf.price:Number(candles.at(-1)?.c);
                fetchedAt=candles.meta?.fetchedAt||Date.now();
                pushActivity("market",symbol+" aquecendo","Hezilex "+have+"/21 · histórico externo temporário","warn");
              }catch(fallbackError){
                throw Object.assign(new Error("aquecendo "+have+"/21 candles · Kronos "+have+"/40"),{code:"HEZILEX_WARMUP",cause:fallbackError});
              }
            }else{
              throw Object.assign(new Error("aquecendo "+have+"/21 candles · Kronos "+have+"/40"),{code:"HEZILEX_WARMUP"});
            }
          }else{
            candles=hf.closed;
            marketSource="hezilex_dom";
            currentPrice=Number.isFinite(hf.price)?hf.price:Number(candles.at(-1)?.c);
            fetchedAt=hf.observedAt||Date.now();
          }
        }else{
          if(!api)throw Object.assign(new Error("feed multiativo ainda aquecendo"),{code:"HEZILEX_WARMUP"});
          candles=await withTimeout(fetchCandles(api,symbol),12000,"Fallback "+symbol);
          marketSource="twelvedata";
          currentPrice=Number(candles.at(-1)?.c);
          fetchedAt=candles.meta?.fetchedAt||Date.now();
        }

        const cq=candleQuality(candles);
        const obs=cq.lastClosedTs||candles.at(-1)?.ts||null;
        S.chartCache.set(symbol,{
          at:Date.now(),raw:candles,observedAt:obs,
          source:marketSource==="hezilex_dom"?"HEZILEX · MULTIATIVO":"TWELVE DATA · FALLBACK",
          currentPrice,direct:marketSource==="hezilex_dom",fetchedAt
        });

        const a=analyze(symbol,candles);
        a.marketSource=marketSource;
        a.livePrice=currentPrice;
        if(Number.isFinite(currentPrice))a.price=currentPrice;

        if(a.stale){
          failures.push(symbol+": dados antigos");
          pushActivity("market",symbol+" ignorado","Dados antigos para análise.","warn");
          continue;
        }

        const persisted=await withTimeout(persistAnalysis(a),12000,"Registro "+symbol);
        a.persisted=persisted;
        await withTimeout(resolveExpired(a),8000,"Resolução "+symbol);
        analyses.push(a);

        const specialist=expertSpecialistFor(a);
        pushActivity(
          "market",
          symbol+" · "+a.regime,
          (specialist?.name||"sem especialista")+" · "+(specialist?specialist.direction+" "+pct(specialist.prob):"aguardando"),
          "ok"
        );
      }catch(e){
        const isWarmup=e?.code==="HEZILEX_WARMUP";
        const isFrozen=e?.code==="HEZILEX_FROZEN";
        const isMinuteLimit=e?.code==="TD_RATE_LIMIT";
        const isDailyLimit=e?.code==="TD_DAILY_LIMIT";
        const isLimit=isMinuteLimit||isDailyLimit;
        const msg=String(e?.message||e);

        if(isLimit){
          rateLimited=true;
          const retry=Number(e?.retryAfterMs||60000);
          maxRetryMs=Math.max(maxRetryMs,retry);
          S.feedState={
            kind:isDailyLimit?"daily_limit":"minute_limit",
            message:isDailyLimit?"Fallback aguardando renovação":"Fallback aguardando janela",
            retryAt:Date.now()+retry
          };
        }else if(isFrozen){
          S.feedState={kind:"frozen",message:symbol+" congelado",retryAt:null};
        }else if(isWarmup){
          S.feedState={kind:"warming",message:"Multiativo aquecendo",retryAt:null};
        }
        failures.push(symbol+": "+msg);
        pushActivity("market",symbol+(isWarmup?" aquecendo":isFrozen?" pausado":" falhou"),msg,(isWarmup||isFrozen)?"warn":"bad");
      }
    }

    let expertRanking=expertPreRank(analyses);
    const minProb=Number(S.settings?.min_probability??.55);
    const minMargin=Number(S.settings?.min_margin??12);

    // Local Expert qualification stands on its own. Kronos is an observer:
    // its agreement/disagreement is recorded for learning, never used to erase
    // a locally qualified signal.
    for(const candidate of expertRanking){
      const routeOk=!!candidate.provenRoute;
      const probabilityOk=Number(candidate.prob)>=minProb;
      const marginOk=Number(candidate.margin)>=minMargin;
      candidate.expertEligible=routeOk&&probabilityOk&&marginOk;
      candidate.expertReasons=routeOk?[]:["ROTA_SEM_EVIDENCIA"];
    }
    const confirmCandidates=expertRanking
      .filter(x=>x.expertEligible&&x.analysis?.candles?.length>=40)
      .slice(0,3);

    let confirmed=null;
    for(const candidate of confirmCandidates){
      try{
        const kr=await withTimeout(
          runKronosModel(candidate.analysis,candidate.analysis.persisted),
          35000,
          "Kronos "+candidate.symbol
        );
        if(!kr){
          candidate.kronosObservation="UNAVAILABLE";
          continue;
        }
        candidate.kronosDirection=kr.direction;
        candidate.kronosConfidence=kr.confidence;
        candidate.kronosConfirmed=kr.direction===candidate.direction;
        candidate.modelName="Expert Router · "+candidate.specialist.name+" + Kronos";
        candidate.model=candidate.specialist.key+"+kronos";
        candidate.kronosObservation=candidate.kronosConfirmed?"AGREES":"DISAGREES";
        if(candidate.kronosConfirmed){
          confirmed=candidate;
          pushActivity("decision","Kronos concorda",candidate.symbol+" · "+candidate.direction+" · observação registrada","ok");
        }else{
          pushActivity("decision","Kronos discorda",candidate.symbol+" · Expert "+candidate.direction+" · Kronos "+kr.direction+" · sinal local continua qualificado","warn");
        }
      }catch(e){
        candidate.kronosObservation="ERROR";
        pushActivity("decision","Kronos indisponível",candidate.symbol+" · "+String(e?.message||e).slice(0,120)+" · não altera a qualificação local","warn");
      }
    }

    // Non-proven routes remain visible for learning, but never take the wheel.
    expertRanking=expertRanking.sort((a,b)=>{
      if(a.expertEligible!==b.expertEligible)return a.expertEligible?-1:1;
      return b.score-a.score;
    });

    S.ranking=expertRanking;
    S.rankingAt=Date.now();
    renderPredictions();

    if(analyses.length){
      S.feedState={kind:"online",message:"Expert online · "+analyses.length+" ativo(s)",retryAt:null};
    }else if(!rateLimited){
      S.feedState={kind:"stale",message:failures[0]||"Sem feeds prontos",retryAt:null};
    }

    if(S.settings?.operating_enabled){
      const decisionTarget=expertRanking.find(x=>x.expertEligible)||expertRanking[0]||null;
      if(decisionTarget){
        await processOperatingDecision(decisionTarget);
      }else{
        S.lastDecisionNote={
          at:Date.now(),
          title:"ABSTAIN",
          text:failures.length?failures.join(" · "):"Nenhum ativo apresentou edge comprovado nesta rodada.",
          state:"warn"
        };
        renderOperatingMode();
      }
    }

    refresh(false).catch(e=>console.warn("post-scan refresh",e));
    if(manual&&S.installation){
      withTimeout(sendCommand("SCAN_NOW"),6000,"Sincronização do Agent").catch(e=>console.warn("SCAN_NOW",e));
    }
  }catch(e){
    const msg=e?.message||String(e);
    if(S.settings?.operating_enabled){
      S.lastDecisionNote={at:Date.now(),title:"ROUTER BLOQUEADO",text:msg,state:"bad"};
      renderOperatingMode();
    }
    pushActivity("error","Falha no Expert Router",msg,"bad");
    toast("Não foi possível analisar",msg,"error");
  }finally{
    S.engineBusy=false;
    S.engineBusySince=0;
    if(localStorage.getItem("mv_running")==="1"){
      const normalMs=(+S.settings.scan_interval_seconds||60)*1000;
      schedule(rateLimited?Math.max(normalMs,maxRetryMs+1200):normalMs);
    }
    render();
  }
}

async function persistAnalysis(a){
  const install=S.installation.install_id,now=new Date(),snapId=crypto.randomUUID(),predAt=now.toISOString(),expires=new Date(now.getTime()+300000).toISOString();
  const snap=await sb.from("lab_market_snapshots").insert({client_event_id:snapId,install_id:install,symbol:a.symbol,observed_at:predAt,current_price:Number.isFinite(Number(a.livePrice))?Number(a.livePrice):a.price,market_source:a.marketSource||"hezilex_dom",regime:a.regime,features:a.features,candles:a.candles.slice(-120)});
  if(snap.error)throw snap.error;
  const championRaw=(S.models.find(x=>String(x.slot).toLowerCase()==="champion")||{model_key:"trend_momentum"}).model_key;
  const champion=modelBaseKey(championRaw);
  const rows=a.models.map(m=>{
    const key=modelBaseKey(m.key),learned=calibratedModelProbability(a,m);
    return{
      client_event_id:crypto.randomUUID(),
      install_id:install,
      snapshot_client_event_id:snapId,
      symbol:a.symbol,
      model_key:m.key,
      model_slot:key===champion?"champion":"challenger",
      direction:m.direction,
      confidence_score:m.confidence,
      buy_score:m.buyScore,
      sell_score:m.sellScore,
      calibrated_probability:learned.prob,
      regime:a.regime,
      reasons:[learned.meta],
      entry_price:a.price,
      predicted_at:predAt,
      expires_at:expires
    };
  });
  const preds=await sb.from("lab_predictions").insert(rows);
  if(preds.error)throw preds.error;
  return{snapId,predAt,expires};
}
function kronosModel(){
  return S.models.find(m=>String(m.model_key)==="kronos_small_v1"&&m.enabled!==false)||null;
}
function kronosModelReady(model=kronosModel()){
  const p=model?.params||{};
  return !!model&&p.endpoint_ready===true;
}
function kronosShadowModel(){
  const m=kronosModel();
  return m&&String(m.slot).toLowerCase()==="shadow"?m:null;
}
function kronosShadowReady(){
  const m=kronosModel();
  return !!m&&kronosModelReady(m)&&String(m.slot).toLowerCase()==="shadow";
}
async function runKronosModel(a,persisted){
  const model=kronosModel();
  if(!kronosModelReady(model)||!persisted?.snapId)return null;
  if(S.kronosShadowBusy.has(persisted.snapId))return null;
  S.kronosShadowBusy.add(persisted.snapId);
  try{
    const slot=String(model.slot||"shadow").toLowerCase();
    const operational=slot==="champion";
    const maxContext=Math.max(40,Math.min(512,Number(model.params?.max_context||512)));
    const candles=(a.candles||[])
      .filter(x=>x.closed!==false)
      .slice(-Math.min(220,maxContext))
      .map(x=>({ts:Number(x.ts),open:Number(x.o),high:Number(x.h),low:Number(x.l),close:Number(x.c)}));
    if(candles.length<40)return null;
    const {data,error}=await withTimeout(sb.functions.invoke("mv-kronos-shadow",{body:{
      model_key:"kronos_small_v1",
      symbol:a.symbol,
      timeframe_seconds:60,
      horizon_minutes:5,
      candles
    }}),30000,"Kronos");
    if(error)throw error;
    const p=data?.prediction||data;
    const buyProb=Math.max(0,Math.min(1,Number(p?.buy_probability)));
    if(!Number.isFinite(buyProb)||!["BUY","SELL"].includes(String(p?.direction||"").toUpperCase()))throw new Error("Resposta Kronos inválida.");
    const direction=String(p.direction).toUpperCase();
    const confidence=direction==="BUY"?buyProb:1-buyProb;
    const margin=Math.round(Math.abs(buyProb-.5)*200);
    const meta={
      source:"kronos",
      slot,
      shadow_only:slot==="shadow",
      decision_weight:operational?1:0,
      model_id:p.model_id||model.params?.model_id||"NeoQuasar/Kronos-small",
      model_revision:p.model_revision||model.params?.model_revision||null,
      tokenizer_id:p.tokenizer_id||model.params?.tokenizer_id||"NeoQuasar/Kronos-Tokenizer-base",
      tokenizer_revision:p.tokenizer_revision||model.params?.tokenizer_revision||null,
      source_commit:p.source_commit||model.params?.source_commit||null,
      expected_price:Number.isFinite(Number(p.expected_price))?Number(p.expected_price):null,
      uncertainty:Number.isFinite(Number(p.uncertainty))?Number(p.uncertainty):null,
      latency_ms:Number.isFinite(Number(p.latency_ms))?Number(p.latency_ms):null,
      context_candles:candles.length,
      sample_paths:Number(p.sample_paths||model.params?.sample_paths||1),
      trajectory:Array.isArray(p.trajectory)?p.trajectory.slice(0,5):[]
    };
    const row={
      client_event_id:crypto.randomUUID(),
      install_id:S.installation.install_id,
      snapshot_client_event_id:persisted.snapId,
      symbol:a.symbol,
      model_key:"kronos_small_v1",
      model_slot:slot,
      direction,
      confidence_score:confidence,
      buy_score:buyProb*100,
      sell_score:(1-buyProb)*100,
      calibrated_probability:confidence,
      regime:a.regime,
      reasons:[meta],
      entry_price:a.price,
      predicted_at:persisted.predAt,
      expires_at:persisted.expires
    };
    const {error:insertError}=await sb.from("lab_predictions").insert(row);
    if(insertError)throw insertError;
    pushActivity("market","Kronos "+slot.toUpperCase(),a.symbol+" · "+direction+" · "+pct(confidence)+(operational?" · pode decidir":" · aprendendo"),"ok");
    renderActivity();
    return{
      key:"kronos_small",
      registryKey:"kronos_small_v1",
      name:"Kronos Small",
      direction,
      confidence,
      margin,
      buyScore:Math.round(buyProb*100),
      sellScore:Math.round((1-buyProb)*100)
    };
  }finally{
    S.kronosShadowBusy.delete(persisted.snapId);
  }
}

async function recordPredictionOutcome(pred,price,observedAt){
  const n=Number(price),at=new Date(observedAt);
  if(!pred?.client_event_id||!Number.isFinite(n)||n<=0||!Number.isFinite(at.getTime()))return null;
  const {data,error}=await sb.rpc("mv_upsert_prediction_outcome",{
    p_prediction_client_event_id:pred.client_event_id,
    p_outcome_price:n,
    p_observed_at:at.toISOString()
  });
  if(error)throw error;
  if(data?.prediction_client_event_id){
    const i=S.outcomes.findIndex(x=>x.prediction_client_event_id===data.prediction_client_event_id);
    if(i>=0)S.outcomes[i]=data;
    else S.outcomes.unshift(data);
    S.outcomes=S.outcomes.slice(0,350);
  }
  return data||null;
}
async function resolveDuePredictionsFromLiveFeed(){
  if(S.outcomeResolveBusy||!S.session||!S.installation||document.hidden)return;
  const now=Date.now();
  const due=(S.predictions||[]).filter(p=>{
    const exp=new Date(p.expires_at).getTime();
    return Number.isFinite(exp)
      &&exp<=now
      &&now-exp<=20000
      &&!outcomeForPrediction(p)
      &&Number.isFinite(Number(p.entry_price));
  });
  if(!due.length)return;
  S.outcomeResolveBusy=true;
  let changed=false;
  try{
    for(const p of due){
      const exp=new Date(p.expires_at).getTime();
      const hf=hezilexMarketFeed(p.symbol);
      const observed=Number(hf?.observedAt);
      const price=Number(hf?.price);
      if(!Number.isFinite(observed)||!Number.isFinite(price))continue;
      const delta=observed-exp;
      if(delta<0||delta>12000)continue;
      try{
        const row=await recordPredictionOutcome(p,price,observed);
        if(row)changed=true;
      }catch(e){
        console.warn("live outcome resolution",p.symbol,p.model_key,e);
      }
    }
  }finally{
    S.outcomeResolveBusy=false;
  }
  if(changed){
    renderModelWarRoom();
    loadLearningSummary(true).catch(()=>{});
  }
}
async function resolveExpired(a){
  const now=new Date(),min=new Date(now.getTime()-12*60000).toISOString();
  const {data:preds,error:predError}=await sb.from("lab_predictions")
    .select("*")
    .eq("symbol",a.symbol)
    .lte("expires_at",now.toISOString())
    .gte("expires_at",min)
    .order("expires_at",{ascending:false})
    .limit(20);
  if(predError)throw predError;
  if(!preds?.length)return;

  const ids=preds.map(x=>x.client_event_id);
  const {data:done,error:doneError}=await sb.from("lab_prediction_outcomes")
    .select("prediction_client_event_id")
    .in("prediction_client_event_id",ids);
  if(doneError)throw doneError;
  const seen=new Set((done||[]).map(x=>x.prediction_client_event_id));
  const unresolved=preds.filter(p=>!seen.has(p.client_event_id)&&Number.isFinite(Number(p.entry_price)));
  if(!unresolved.length)return;

  const expiries=unresolved.map(p=>new Date(p.expires_at).getTime()).filter(Number.isFinite);
  if(!expiries.length)return;
  const from=new Date(Math.min(...expiries)).toISOString();
  const to=new Date(Math.max(...expiries)+120000).toISOString();
  const {data:snaps,error:snapError}=await sb.from("lab_market_snapshots")
    .select("symbol,observed_at,current_price")
    .eq("symbol",a.symbol)
    .gte("observed_at",from)
    .lte("observed_at",to)
    .order("observed_at",{ascending:true})
    .limit(240);
  if(snapError)throw snapError;

  for(const p of unresolved){
    const exp=new Date(p.expires_at).getTime();
    const snap=(snaps||[]).find(x=>{
      const t=new Date(x.observed_at).getTime();
      return Number.isFinite(t)&&t>=exp&&t-exp<=120000&&Number.isFinite(Number(x.current_price));
    });
    if(!snap)continue;
    try{
      await recordPredictionOutcome(p,Number(snap.current_price),snap.observed_at);
    }catch(e){
      console.warn("snapshot outcome resolution",p.symbol,p.model_key,e);
    }
  }
}
function rank(analyses){
  return expertPreRank(analyses);
}

function agentOnline(){
  return !!S.status?.updated_at && Date.now()-new Date(S.status.updated_at).getTime()<60000;
}
function effectiveOperatingMode(){
  return String(S.settings?.operating_mode||"SIMULATION").toUpperCase()==="DEMO_AUTO"?"DEMO_AUTO":"SIMULATION";
}
function openTradeInfo(){
  const fromStatus=S.status?.metadata?.openTrade;
  if(fromStatus?.id)return fromStatus;
  const row=S.trades.find(x=>!x.settled_at&&!x.result);
  return row?{id:row.client_event_id,symbol:row.symbol,direction:row.direction,openedAt:row.opened_at,expiresAt:row.expires_at}:null;
}
function operatingRiskState(){
  const sessionStart=S.settings?.risk_session_started_at?new Date(S.settings.risk_session_started_at).getTime():null;
  const t=todayTrades().filter(x=>!sessionStart||new Date(x.opened_at).getTime()>=sessionStart);
  const pnl=t.reduce((a,x)=>a+Number(x.pnl||0),0),losses=consecutiveLosses(t),open=openTradeInfo();
  return {
    pnl:Number(pnl.toFixed(4)),
    trades:t.length,
    consecutive_losses:losses,
    daily_target:Number(S.settings.daily_target||0),
    daily_stop:Number(S.settings.daily_stop||0),
    max_trades:Number(S.settings.max_trades_per_day||0),
    max_losses:Number(S.settings.max_consecutive_losses||0),
    open_trade:open||null,
    session_started_at:S.settings?.risk_session_started_at||null
  };
}
function evaluateOpportunity(o){
  const risk=operatingRiskState(),reasons=[];
  if(!o)reasons.push("SEM_OPORTUNIDADE");
  if(o?.expertMode&&!o?.provenRoute)reasons.push("ROTA_SEM_EVIDENCIA");
  if(o&&o.prob<Number(S.settings.min_probability))reasons.push("PROBABILIDADE_BAIXA");
  if(o&&o.margin<Number(S.settings.min_margin))reasons.push("MARGEM_BAIXA");
  if(risk.pnl>=Number(S.settings.daily_target))reasons.push("META_DIARIA_ATINGIDA");
  if(risk.pnl<=-Math.abs(Number(S.settings.daily_stop)))reasons.push("STOP_DIARIO_ATINGIDO");
  if(risk.trades>=Number(S.settings.max_trades_per_day))reasons.push("LIMITE_DE_TRADES");
  if(risk.consecutive_losses>=Number(S.settings.max_consecutive_losses))reasons.push("LIMITE_DE_LOSSES");
  if(risk.open_trade)reasons.push("OPERACAO_ABERTA");
  const eligible=reasons.length===0;
  return {eligible,reasons,risk};
}
async function persistDecision(o,evaluation,mode){
  if(!S.session)return null;
  const decision=evaluation.eligible?(mode==="DEMO_AUTO"?"EXECUTE_DEMO":"WOULD_TRADE"):"BLOCKED";
  const row={
    client_event_id:crypto.randomUUID(),
    user_id:S.session.user.id,
    install_id:S.installation?.install_id||null,
    mode,
    symbol:o.symbol,
    direction:o.direction,
    probability:o.prob,
    margin:o.margin,
    model_key:o.model,
    regime:o.regime,
    reference_price:o.price,
    eligible:evaluation.eligible,
    decision,
    block_reason:evaluation.reasons.join(",")||null,
    risk_state:evaluation.risk,
    metadata:{
      source:o.expertMode?"moedaverde_expert_router_v1":"moedaverde_operate_v1",
      threshold_probability:Number(S.settings.min_probability),
      threshold_margin:Number(S.settings.min_margin),
      expert_mode:!!o.expertMode,
      proven_route:!!o.provenRoute,
      specialist:o.specialist?.key||o.model||null,
      specialist_probability:Number(o.prob),
      kronos_confirmed:!!o.kronosConfirmed,
      kronos_direction:o.kronosDirection||null,
      kronos_confidence:Number.isFinite(Number(o.kronosConfidence))?Number(o.kronosConfidence):null,
      kronos_observation:o.kronosObservation||null,
      kronos_gate:false,
      snapshot_client_event_id:o.analysis?.persisted?.snapId||null,
      candle_count:Array.isArray(o.analysis?.candles)?o.analysis.candles.filter(x=>x.closed!==false).length:null,
      entry_features:o.analysis?.features||null,
      abstain_reasons:o.expertReasons||[]
    }
  };

  const local={...row,id:null,created_at:new Date().toISOString(),persisted:false};
  S.lastDecisionNote=null;
  S.decisions.unshift(local);
  S.decisions=S.decisions.slice(0,100);
  renderOperatingMode();

  if(!row.install_id){
    pushActivity("decision","Decisão não salva","Sem instalação ativa para associar ao registro.","warn");
    return local;
  }

  try{
    const {data,error}=await withTimeout(
      sb.from("mv_trade_decisions").insert(row).select("id,client_event_id,decision").single(),
      8000,
      "Registro da decisão"
    );
    if(error)throw error;
    Object.assign(local,data,{persisted:true});
    return local;
  }catch(e){
    console.warn("decision persist",e);
    pushActivity("decision","Decisão exibida, mas não salva",String(e?.message||e),"warn");
    return local;
  }
}
async function processOperatingDecision(o){
  if(!S.settings?.operating_enabled)return;
  const mode=effectiveOperatingMode();
  const evaluation=evaluateOpportunity(o);
  const decision=await persistDecision(o,evaluation,mode);
  if(!evaluation.eligible){
    pushActivity("decision","Modo operar bloqueou",o.symbol+" · "+evaluation.reasons.join(" · "),"warn");
    return;
  }
  if(mode==="SIMULATION"){
    pushActivity("decision",evaluation.eligible?"SIMULAÇÃO: eu operaria":"SIMULAÇÃO: não operaria",o.symbol+" · "+o.direction+" · "+pct(o.prob)+" · "+o.model,evaluation.eligible?"ok":"warn");
    return;
  }
  if(!decision?.persisted){
    pushActivity("decision","DEMO AUTO bloqueado","A decisão não foi persistida; execução bloqueada por segurança.","bad");
    return;
  }

  // Execution must use a fresh Agent heartbeat. The scanner can run longer than
  // the UI health interval, so never reject a qualified DEMO order from stale
  // in-memory status.
  try{
    await withTimeout(resolveLiveInstallation(true),6000,"Atualização do Agent");
  }catch(e){
    console.warn("pre-execution Agent refresh",e);
  }

  if(!agentOnline()){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED","AGENT_OFFLINE",null);
    pushActivity("decision","DEMO AUTO bloqueado","Agent realmente offline após atualização do heartbeat.","bad");
    return;
  }
  if(!S.status?.running){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED","AGENT_NAO_ARMADO",null);
    pushActivity("decision","DEMO AUTO bloqueado","Agent não está ARMADO.","warn");
    return;
  }
  if(!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED","PROTECAO_DEMO_5M",null);
    pushActivity("decision","DEMO AUTO bloqueado","Conta DEMO + 5 min não confirmada.","bad");
    return;
  }

  const cmd=await sendCommand("PREPARE_DEMO_TRADE",{
    symbol:o.symbol,
    direction:o.direction,
    expiry_seconds:300,
    confidence_score:o.prob,
    payload:{
      source:o.expertMode?"moedaverde_expert_router_v1":"moedaverde_operate",
      model:o.model,
      specialist:o.specialist?.key||o.model,
      regime:o.regime,
      reference_price:o.price,
      decision_event_id:decision?.client_event_id||null,
      kronos_confirmed:!!o.kronosConfirmed,
      kronos_direction:o.kronosDirection||null,
      kronos_confidence:Number.isFinite(Number(o.kronosConfidence))?Number(o.kronosConfidence):null,
      snapshot_client_event_id:o.analysis?.persisted?.snapId||null,
      demo_stake_observed:160
    }
  });
  if(cmd?.error){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED",cmd.error.message||String(cmd.error),null);
    pushActivity("decision","Falha ao executar DEMO",cmd.error.message||String(cmd.error),"bad");
    return;
  }
  const commandId=cmd?.data?.id||null;
  await markDecisionExecution(decision?.id,"EXECUTE_DEMO",null,commandId);
  pushActivity("decision","DEMO enviada",o.symbol+" · "+o.direction+" · "+pct(o.prob),"ok");
}
async function markDecisionExecution(id,decision,reason,commandId){
  if(!id)return;
  const patch={decision,block_reason:reason||null};
  if(commandId)patch.executed_command_id=commandId;
  await sb.from("mv_trade_decisions").update(patch).eq("id",id).eq("user_id",S.session.user.id);
  const local=S.decisions.find(x=>x.id===id);if(local)Object.assign(local,patch);
  renderOperatingMode();
}
async function resolveLiveInstallation(force=false){
  if(!S.session)return null;

  const currentAge=S.status?.updated_at?Date.now()-new Date(S.status.updated_at).getTime():Infinity;
  if(!force&&S.installation&&currentAge<15000)return S.installation;

  let installations=S.installations||[];
  if(force||!installations.length){
    const {data,error}=await sb.from("mv_installations")
      .select("install_id,label,platform,active,claimed_at,last_seen_at")
      .eq("user_id",S.session.user.id)
      .eq("active",true)
      .order("last_seen_at",{ascending:false})
      .limit(20);
    if(error)throw error;
    installations=(data||[]).filter(x=>x.platform!=="cloud");
    S.installations=installations;
  }

  if(!installations.length){
    S.installation=null;
    S.status=null;
    return null;
  }

  const ids=installations.map(x=>x.install_id);
  const {data:statuses,error:statusError}=await sb.from("mv_extension_status")
    .select("install_id,running,is_demo,expiry_minutes,current_symbol,balance,metadata,updated_at")
    .in("install_id",ids);
  if(statusError)throw statusError;

  const byId=new Map((statuses||[]).map(x=>[x.install_id,x]));
  const ranked=installations.map(inst=>{
    const st=byId.get(inst.install_id)||null;
    const statusTs=st?.updated_at?new Date(st.updated_at).getTime():0;
    const seenTs=inst.last_seen_at?new Date(inst.last_seen_at).getTime():0;
    return {inst,st,statusTs,seenTs};
  }).sort((a,b)=>(b.statusTs-a.statusTs)||(b.seenTs-a.seenTs));

  const chosen=ranked[0]||null;
  S.installation=chosen?.inst||null;
  S.status=chosen?.st||null;
  return S.installation;
}

async function ensureActiveInstallation(){
  const age=S.status?.updated_at?Date.now()-new Date(S.status.updated_at).getTime():Infinity;
  if(S.installation&&age<15000)return S.installation;
  return resolveLiveInstallation(true);
}
async function sendCommand(type,extra={}){
  const install=await ensureActiveInstallation();
  if(!install)return {data:null,error:new Error("Agent não vinculado.")};
  return sb.from("mv_commands")
    .insert({user_id:S.session.user.id,install_id:install.install_id,command_type:type,...extra})
    .select("id,status,created_at")
    .single();
}
async function hasOpenDemoTrade(){
  if(openTradeInfo())return true;
  if(!S.installation)return false;
  const {data}=await sb.from("lab_demo_actions")
    .select("id")
    .eq("install_id",S.installation.install_id)
    .is("settled_at",null)
    .limit(1);
  return !!data?.length;
}
async function manualDemoTrade(direction){
  await ensureActiveInstallation();
  if(!S.installation){toast("Agent não disponível","Aguarde o vínculo carregar.","error");return}
  await healthRefresh(false);
  if(!S.status?.running){toast("Arme o Agent","O teste manual só é liberado com o Agent ARMADO.","error");return}
  if(!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5){toast("Proteção ativa","Conta DEMO + 5 minutos precisam estar confirmados.","error");return}
  if(await hasOpenDemoTrade()){toast("Operação em andamento","Aguarde a operação DEMO atual encerrar.","warn");return}
  const symbol=$("agentAssetSymbol")?.value||"";
  if(!symbol){toast("Escolha um ativo","Selecione o ativo antes do teste.","error");return}
  const label=direction==="BUY"?"COMPRA":"VENDA";
  if(!window.confirm("Executar exatamente 1 "+label+" DEMO em "+symbol+" com 5 minutos?\n\nIsso não ativa o modo operar."))return;
  const {error}=await sendCommand("PREPARE_DEMO_TRADE",{symbol,direction,expiry_seconds:300,payload:{source:"manual_shell_test",manual:true,test_only:true}});
  if(error){toast("Falha no teste DEMO",error.message||String(error),"error");return}
  toast("1 operação DEMO enviada",symbol+" · "+label+" · 5 min","success");
  pushActivity("decision","Teste DEMO enviado",symbol+" · "+label,"ok");
}
async function startOperating(){
  const btn=$("startOperate");
  if(btn){btn.disabled=true;btn.textContent="ATIVANDO…";}
  try{
    const uid=S.session?.user?.id;
    if(!uid)throw new Error("Sessão do site indisponível.");

    const now=new Date().toISOString();
    const {error}=await withTimeout(
      sb.from("mv_settings").upsert({
        user_id:uid,
        operating_enabled:true,
        operating_mode:"SIMULATION",
        updated_at:now
      },{onConflict:"user_id"}),
      8000,
      "Ativação da simulação"
    );
    if(error)throw error;

    S.settings={...(S.settings||defaults()),operating_enabled:true,operating_mode:"SIMULATION",updated_at:now};
    sessionStorage.removeItem("mv_demo_auto_session");
    cacheSettings(S.settings);

    if(localStorage.getItem("mv_running")!=="1")await startCentral(false);

    S.lastDecisionNote={
      at:Date.now(),
      title:"SIMULAÇÃO ATIVA",
      text:"Preparando a primeira análise do cérebro…",
      state:"ok"
    };
    pushActivity("decision","Modo Operar ativado","SIMULAÇÃO: nenhuma ordem é enviada.","ok");
    toast("SIMULAÇÃO ATIVA","O cérebro está analisando. Nenhuma ordem será enviada.","success");
    renderOperatingMode();
    renderControlState();

    const attemptScan=()=>{
      if(!S.settings?.operating_enabled)return;
      if(S.engineBusy){
        setTimeout(attemptScan,700);
        return;
      }
      scan(true).catch(e=>console.warn("first simulation scan",e));
    };
    setTimeout(attemptScan,180);
  }catch(e){
    console.error("startOperating",e);
    S.settings={...(S.settings||defaults()),operating_enabled:false,operating_mode:"SIMULATION"};
    S.lastDecisionNote={
      at:Date.now(),
      title:"FALHA AO ATIVAR",
      text:String(e?.message||e),
      state:"bad"
    };
    toast("Não foi possível ativar a simulação",String(e?.message||e),"error");
  }finally{
    renderOperatingMode();
    renderControlState();
  }
}
async function stopOperating(){
  sessionStorage.removeItem("mv_demo_auto_session");S.operateConfirmUntil=0;
  try{
    const {error}=await withTimeout(
      sb.from("mv_settings").upsert({
        user_id:S.session.user.id,
        operating_enabled:false,
        operating_mode:"SIMULATION",
        updated_at:new Date().toISOString()
      },{onConflict:"user_id"}),
      8000,
      "Pausa do Modo Operar"
    );
    if(error)throw error;
    S.settings={...(S.settings||defaults()),operating_enabled:false,operating_mode:"SIMULATION"};
    cacheSettings(S.settings);
    S.lastDecisionNote=null;
    pushActivity("decision","Modo Operar pausado","Nenhuma operação automática DEMO será enviada.","warn");
    toast("Modo Operar pausado","Scanner pode continuar analisando normalmente.","warn");
  }catch(e){
    console.error("stopOperating",e);
    toast("Não foi possível pausar",String(e?.message||e),"error");
  }
  renderOperatingMode();renderControlState();
}
async function toggleDemoAuto(){
  if(sessionStorage.getItem("mv_demo_auto_session")==="1"){
    sessionStorage.removeItem("mv_demo_auto_session");S.operateConfirmUntil=0;
    await sb.from("mv_settings").update({operating_mode:"SIMULATION",updated_at:new Date().toISOString()}).eq("user_id",S.session.user.id);
    S.settings.operating_mode="SIMULATION";
    toast("DEMO automático bloqueado","O Modo Operar voltou para SIMULAÇÃO.","warn");
    renderOperatingMode();return;
  }
  if(!S.settings?.operating_enabled){toast("Ative o Modo Operar","Primeiro ative a simulação.","error");return}
  await healthRefresh(false);
  if(!agentOnline()||!S.status?.running||!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5){
    toast("Proteção ativa","Para liberar DEMO automático: Agent ONLINE + ARMADO + Conta DEMO + 5 min.","error");return;
  }
  if(Date.now()>S.operateConfirmUntil){
    S.operateConfirmUntil=Date.now()+7000;
    toast("Confirmação necessária","Clique novamente em “CONFIRMAR DEMO AUTO” em até 7 segundos.","warn");
    renderOperatingMode();return;
  }
  sessionStorage.setItem("mv_demo_auto_session","1");S.operateConfirmUntil=0;
  await sb.from("mv_settings").update({operating_mode:"DEMO_AUTO",updated_at:new Date().toISOString()}).eq("user_id",S.session.user.id);
  S.settings.operating_mode="DEMO_AUTO";
  toast("DEMO automático liberado nesta sessão","As proteções de risco, conta DEMO, 5 min e operação única continuam obrigatórias.","success");
  renderOperatingMode();
}
function renderOperatingMode(){
  const pill=$("operateModePill");if(!pill)return;
  const enabled=!!S.settings?.operating_enabled,mode=effectiveOperatingMode(),demoAuto=mode==="DEMO_AUTO";
  pill.textContent=enabled?(demoAuto?"DEMO AUTO · ATIVO":"SIMULAÇÃO · ATIVA"):"PARADO";
  pill.className="pill "+(enabled?"ok":"");
  if($("startOperate")){
    $("startOperate").disabled=enabled;
    $("startOperate").textContent=enabled?"SIMULAÇÃO ATIVA ✓":"Ativar SIMULAÇÃO";
    $("startOperate").classList.toggle("is-active",enabled);
  }
  if($("stopOperate"))$("stopOperate").disabled=!enabled;
  const unlock=$("unlockDemoAuto");
  if(unlock){
    if(demoAuto)unlock.textContent="Voltar para SIMULAÇÃO";
    else if(Date.now()<S.operateConfirmUntil)unlock.textContent="CONFIRMAR DEMO AUTO";
    else unlock.textContent="Desbloquear DEMO automático";
    unlock.disabled=!enabled;
  }
  if($("operateState"))$("operateState").textContent=enabled?"ATIVO":"PARADO";
  if($("executeModeState"))$("executeModeState").textContent=demoAuto?"DEMO AUTOMÁTICO":"SIMULAÇÃO";
  const open=openTradeInfo();
  if($("openTradeState"))$("openTradeState").textContent=open?(String(open.symbol||"operação")+" · "+String(open.direction||"")):"nenhuma";
  const risk=operatingRiskState();
  if($("riskPnl")){$("riskPnl").textContent=moneySigned(risk.pnl);$("riskPnl").className=risk.pnl>0?"buy":risk.pnl<0?"sell":""}
  if($("riskTrades"))$("riskTrades").textContent=risk.trades+" / "+risk.max_trades;
  if($("riskLosses"))$("riskLosses").textContent=risk.consecutive_losses+" / "+risk.max_losses;
  const gate=evaluateOpportunity(S.ranking?.[0]||null);
  if($("riskGate")){$("riskGate").textContent=gate.eligible?"LIBERADO":"BLOQUEADO";$("riskGate").className=gate.eligible?"buy":"sell"}
  const d=S.decisions?.[0];
  const dAt=d?.created_at?new Date(d.created_at).getTime():0;
  const note=S.lastDecisionNote;
  if($("lastDecisionAt"))$("lastDecisionAt").textContent=note?.at&&note.at>dAt?humanAge(Date.now()-note.at):(dAt?humanAge(Date.now()-dAt):"—");
  const box=$("operateDecision");
  if(!box)return;
  if(note?.at&&note.at>dAt){
    const cls=note.state==="bad"?"no":note.state==="warn"?"warn":"yes";
    box.innerHTML='<div class="brain-decision-shell brain-note-state">'+
      '<div class="brain-decision-head"><span class="brain-auto"><i></i> MARKET BRAIN</span><span class="brain-mode">SIMULATION</span></div>'+
      '<div class="brain-note '+cls+'"><strong>'+esc(note.title)+'</strong><small>'+esc(note.text)+'</small></div>'+
      '</div>';
    return;
  }
  if(!d){box.innerHTML='<div class="brain-decision-shell brain-note-state"><div class="brain-decision-head"><span class="brain-auto"><i></i> MARKET BRAIN</span><span class="brain-mode">SIMULAÇÃO</span></div><div class="brain-note neutral"><strong>Nenhuma decisão ainda</strong><small>O próximo scan vai escolher automaticamente a melhor oportunidade e explicar a decisão aqui.</small></div></div>';return}
  const decision=String(d.decision||""),decisionMode=String(d.mode||"SIMULATION").toUpperCase(),simulation=decisionMode==="SIMULATION";
  const yes=decision==="WOULD_TRADE"||decision==="EXECUTE_DEMO"||decision==="EXECUTED_DEMO";
  const label=decision==="EXECUTED_DEMO"?"DEMO EXECUTADA":decision==="EXECUTION_FAILED"?"EXECUÇÃO FALHOU":decision==="EXECUTE_DEMO"?"ORDEM DEMO ENVIADA":simulation&&decision==="WOULD_TRADE"?"TERIA OPERADO":"NÃO OPERARIA";
  let reason=humanDecisionReason(d.block_reason);
  if(simulation&&decision==="WOULD_TRADE")reason="Critérios atendidos na simulação. Nenhuma ordem foi enviada ao Agent ou à Hezilex.";
  const probability=Math.max(0,Math.min(100,Number(d.probability||0)*100)),direction=String(d.direction||"—").toUpperCase(),directionClass=direction==="BUY"?"buy":direction==="SELL"?"sell":"hold",arrow=direction==="BUY"?"↗":direction==="SELL"?"↘":"→",modelLabel=String(d.model_key||"—").replaceAll("_"," "),hezSymbol=String(S.status?.current_symbol||"—");
  let executionState,executionDetail,executionClass="neutral";
  if(simulation){executionState="SIMULAÇÃO — NENHUMA ORDEM ENVIADA";executionDetail="Ativo analisado: "+String(d.symbol||"—")+" · Hezilex permanece em "+hezSymbol+".";executionClass="simulation"}
  else if(decision==="EXECUTED_DEMO"){executionState="EXECUÇÃO DEMO CONFIRMADA";executionDetail="O Agent confirmou a ordem DEMO. Ativo reportado pela Hezilex: "+hezSymbol+".";executionClass="executed"}
  else if(decision==="EXECUTE_DEMO"){executionState="ORDEM DEMO ENVIADA — AGUARDANDO CONFIRMAÇÃO";executionDetail="Sinal: "+String(d.symbol||"—")+" · ativo atual reportado: "+hezSymbol+".";executionClass="pending"}
  else if(decision==="EXECUTION_FAILED"){executionState="NÃO EXECUTADO";executionDetail="O Agent não confirmou a execução. Hezilex reporta "+hezSymbol+".";executionClass="failed"}
  else{executionState="SEM ORDEM";executionDetail="A decisão foi bloqueada antes de qualquer execução."}
  box.innerHTML='<div class="brain-decision-shell">'+
    '<div class="brain-decision-head">'+
      '<span class="brain-auto"><i></i> AUTO-SELECIONADO PELO SCANNER</span>'+
      '<span class="brain-mode">'+esc(simulation?"SIMULAÇÃO · SEM ORDEM":decisionMode)+'</span>'+
    '</div>'+
    '<div class="brain-execution-banner '+executionClass+'"><strong>'+esc(executionState)+'</strong><small>'+esc(executionDetail)+'</small></div>'+
    '<div class="brain-trade-row">'+
      '<div class="brain-symbol-wrap"><small>'+(simulation?"Ativo analisado — não executado":"Ativo da decisão")+'</small><strong class="brain-symbol">'+esc(d.symbol||"—")+'</strong></div>'+
      '<div class="brain-direction '+directionClass+'"><span>'+arrow+'</span>'+esc(direction)+'</div>'+
    '</div>'+
    '<div class="brain-confidence">'+
      '<div class="brain-confidence-head"><span>Convicção do modelo</span><b>'+probability.toFixed(1)+'%</b></div>'+
      '<div class="brain-confidence-track"><i style="width:'+probability.toFixed(1)+'%"></i></div>'+
    '</div>'+
    '<div class="brain-metrics">'+
      '<div><span>Veredito</span><b class="'+(yes?"buy":"sell")+'">'+esc(label)+'</b></div>'+
      '<div><span>Margem</span><b>'+esc(d.margin??"—")+'</b></div>'+
      '<div><span>Modelo</span><b>'+esc(modelLabel)+'</b></div>'+
      '<div><span>Regime</span><b>'+esc(d.regime||"—")+'</b></div>'+
    '</div>'+
    '<div class="brain-rationale"><span>POR QUE</span><p>'+esc(reason)+'</p></div>'+
  '</div>';
}

function humanDecisionReason(value){
  if(!value)return"Critérios de probabilidade, margem e risco atendidos.";
  const map={
    SEM_OPORTUNIDADE:"Sem oportunidade qualificada nesta rodada.",
    PROBABILIDADE_BAIXA:"Probabilidade abaixo do mínimo configurado.",
    MARGEM_BAIXA:"Margem do sinal abaixo do mínimo configurado.",
    META_DIARIA_ATINGIDA:"Meta diária já atingida; novas entradas bloqueadas.",
    STOP_DIARIO_ATINGIDO:"Stop diário atingido; novas entradas bloqueadas.",
    LIMITE_DE_TRADES:"Limite diário de trades atingido.",
    LIMITE_DE_LOSSES:"Limite de perdas consecutivas atingido.",
    OPERACAO_ABERTA:"Já existe uma operação DEMO aberta.",
    AGENT_OFFLINE:"Agent offline ou sem sincronização recente.",
    AGENT_NAO_ARMADO:"Agent não está armado.",
    PROTECAO_DEMO_5M:"Conta DEMO + 5 minutos não confirmada."
  };
  return String(value).split(",").map(x=>map[x]||x.replaceAll("_"," ").toLowerCase()).join(" · ");
}
function pushActivity(type,title,detail,state="ok"){
  S.activity.unshift({type,title,detail,state,at:Date.now()});
  S.activity=S.activity.slice(0,8);
}
function countdown(ms){
  if(!Number.isFinite(ms)||ms<=0)return"agora";
  const s=Math.ceil(ms/1000),m=Math.floor(s/60),r=s%60;
  return m?m+":"+String(r).padStart(2,"0"):s+"s";
}
function renderControlState(){
  if(!$("start"))return;
  const running=localStorage.getItem("mv_running")==="1";
  $("enginePill").textContent=running?"ATIVA":"PARADA";$("enginePill").className="pill "+(running?"ok":"");
  $("centralHero").classList.toggle("running",running);
  $("centralTitle").textContent=running?"Central ativa":"Central parada";
  $("centralMeta").textContent=running?(S.engineBusy?"Analisando mercado agora.":"Scanner automático ligado."):"Nenhuma análise automática está sendo iniciada.";
  $("start").disabled=running;
  $("start").classList.toggle("is-running",running);
  $("startLabel").textContent=running?"CENTRAL ATIVA ✓":"Iniciar central";
  $("stop").disabled=!running;
  $("start").classList.toggle("hidden",running);
  $("stop").classList.toggle("hidden",!running);
  $("startLabel").textContent="Iniciar aprendizado";
  if($("learningState"))$("learningState").textContent=running?"ATIVO":"PAUSADO";
  if($("simpleKronosState")){
    const km=kronosModel();
    $("simpleKronosState").textContent=kronosModelReady(km)
      ?"CONECTADO · "+String(km.slot||"shadow").toUpperCase()
      :km
        ?"OFFLINE · ENDPOINT"
        :"NÃO CONFIGURADO";
  }
  if($("simpleFeedState")){
    const fs=S.feedState||{kind:"unknown",message:"Aguardando"};
    $("simpleFeedState").textContent=fs.message||"Aguardando";
    $("simpleFeedState").className=["error","daily_limit"].includes(fs.kind)?"sell":fs.kind==="online"?"buy":"";
  }

  const brain=currentBrainDecision();
  const ranked=brain.ranked,decision=brain.recentDecision;
  const analysisSymbol=S.engineBusy?(S.lastScanBatch[0]||brain.current||"—"):(ranked?.symbol||decision?.symbol||brain.current||"—");
  if($("analysisSymbol"))$("analysisSymbol").textContent=analysisSymbol;
  if($("analysisModel"))$("analysisModel").textContent=ranked?.modelName||ranked?.model||decision?.model_key||"aguardando rodada";
  if($("analysisProbability")){
    const pr=ranked?.prob??(decision?Number(decision.probability):NaN);
    $("analysisProbability").textContent=Number.isFinite(Number(pr))?pct(Number(pr)):"—";
  }
  if($("analysisUniverse")){
    const feeds=Object.keys(S.status?.metadata?.marketFeeds||{});
    const ready=feeds.filter(s=>hezilexMarketFeed(s)?.readyBase).length;
    $("analysisUniverse").textContent=feeds.length?(ready+" prontos · "+feeds.length+" vistos"):"1 ativo";
  }
  if($("analysisKronos")){
    const confirmed=!!ranked?.kronosConfirmed;
    const kdir=ranked?.kronosDirection||null;
    $("analysisKronos").textContent=!kronosModelReady()
      ?"INDISPONÍVEL"
      :confirmed
        ?"CONCORDA · "+kdir
        :kdir
          ?"DISCORDA · "+kdir
          :ranked?.provenRoute
            ?"AGUARDANDO INFERÊNCIA"
            :"NÃO CONSULTADO";
    $("analysisKronos").className=confirmed?"buy":kdir?"sell":"";
  }
  if($("analysisAction")){
    let label="ABSTAIN",cls="";
    if(S.engineBusy){label="ANALISANDO";}
    else if(decision){
      const dec=String(decision.decision||"");
      if(["EXECUTE_DEMO","EXECUTED_DEMO"].includes(dec)){label=String(decision.direction||"").toUpperCase();cls=label==="BUY"?"buy":"sell";}
      else if(dec==="EXECUTION_FAILED"){label="FALHA";cls="sell";}
      else if(dec==="BLOCKED"){label="ABSTAIN";}
    }else if(ranked){
      label=ranked.expertEligible?ranked.direction:"ABSTAIN";
      cls=ranked.expertEligible?(label==="BUY"?"buy":"sell"):"";
    }
    $("analysisAction").textContent=label;
    $("analysisAction").className=cls;
  }
  if($("rankingSync")){
    const aligned=!!ranked&&(!brain.current||compact(ranked.symbol)===compact(brain.current));
    $("rankingSync").textContent=S.engineBusy
      ?"COMPARANDO ATIVOS"
      :ranked
        ?"EXPERT #1 · "+ranked.symbol+" · "+ranked.regime
        :"AGUARDANDO PRÓXIMA RODADA";
    $("rankingSync").className=ranked?.expertEligible?"buy":"";
  }
  if($("analysisExecution")){
    const open=openTradeInfo();
    const armed=!!S.status?.running&&!!S.status?.is_demo&&Number(S.status?.expiry_minutes||0)===5;
    $("analysisExecution").textContent=open
      ?"OPERAÇÃO ABERTA"
      :effectiveOperatingMode()==="DEMO_AUTO"&&armed
        ?"DEMO AUTO ARMADO"
        :"AGUARDANDO";
    $("analysisExecution").className=(effectiveOperatingMode()==="DEMO_AUTO"&&armed)?"buy":"";
  }
  if(S.engineBusy&&S.engineBusySince&&Date.now()-S.engineBusySince>45000){
    S.engineBusy=false;
    S.engineBusySince=0;
    pushActivity("error","Scanner liberado","Watchdog removeu um estado de análise preso.","warn");
  }
  $("scan").disabled=S.engineBusy;
  $("scan").textContent=S.engineBusy?"Analisando…":"Analisar agora";
  const armed=!!S.status?.running;
  if($("armAgent"))$("armAgent").disabled=armed;
  if($("disarmAgent"))$("disarmAgent").disabled=!armed;
  if($("agentExecutionState"))$("agentExecutionState").textContent=armed?"ARMADO":"PARADO";
  if($("switchAgentAsset"))$("switchAgentAsset").disabled=armed||!S.status?.is_demo||Number(S.status?.expiry_minutes||0)!==5;
  const manualReady=armed&&!!S.status?.is_demo&&Number(S.status?.expiry_minutes||0)===5&&!openTradeInfo();
  if($("testBuyDemo"))$("testBuyDemo").disabled=!manualReady;
  if($("testSellDemo"))$("testSellDemo").disabled=!manualReady;
  renderOperatingMode();
  $("lastScan").textContent=S.lastScanAt?humanAge(Date.now()-S.lastScanAt):"ainda não";
  $("nextScan").textContent=running?(S.engineBusy?"agora":countdown((S.nextScanAt||Date.now())-Date.now())):"—";
  $("chartCountdown").textContent=running?(S.engineBusy?"analisando":countdown((S.nextScanAt||Date.now())-Date.now())):"central parada";
}
function renderActivity(){
  const el=$("activityFeed");if(!el)return;
  const rows=[];
  if(S.engineBusy)rows.push({at:Date.now(),icon:"↻",title:"Scanner em execução",detail:S.lastScanBatch.join(" · ")||"Consultando mercado",state:"ok"});
  else if(localStorage.getItem("mv_running")==="1")rows.push({at:Date.now(),icon:"▶",title:"Scanner aguardando",detail:"Próxima rodada em "+countdown((S.nextScanAt||Date.now())-Date.now()),state:"ok"});
  else rows.push({at:Date.now(),icon:"Ⅱ",title:"Scanner pausado",detail:"Clique em Iniciar central para rodar análises.",state:"warn"});
  if(S.status?.updated_at)rows.push({at:new Date(S.status.updated_at).getTime(),icon:"H",title:"Hezilex sincronizada",detail:(S.status.is_demo?"DEMO":"Conta não confirmada")+" · "+(S.status.expiry_minutes||"—")+" min · "+money(S.status.balance),state:Date.now()-new Date(S.status.updated_at).getTime()<90000?"ok":"warn"});
  if(S.lastMarketAt){const q=S.marketAudit?.quality;rows.push({at:S.lastMarketAt,icon:"M",title:"Feed analítico recebido",detail:(S.marketAudit?.source||"Market data")+" · qualidade "+(q?.score??"—")+"% · "+humanAge(Date.now()-S.lastMarketAt),state:q?.fresh?"ok":"warn"})}
  const currentSymbol=String(S.status?.current_symbol||"");
  const p=S.predictions.find(x=>!currentSymbol||compact(x.symbol)===compact(currentSymbol));
  if(p)rows.push({at:new Date(p.predicted_at).getTime(),icon:"AI",title:"Última previsão",detail:p.symbol+" · "+p.direction+" · "+pct(Number(p.calibrated_probability||p.confidence_score||0)),state:"ok"});
  rows.push(...S.activity.map(a=>({at:a.at,icon:a.type==="market"?"M":a.type==="scan"?"↻":a.type==="error"?"!":"C",title:a.title,detail:a.detail,state:a.state})));
  const unique=rows.sort((a,b)=>b.at-a.at).slice(0,6);
  el.innerHTML=unique.map(r=>'<div class="activity-row"><span class="activity-time">'+new Date(r.at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"})+'</span><span class="activity-icon">'+esc(r.icon)+'</span><div class="activity-copy"><b>'+esc(r.title)+'</b><small>'+esc(r.detail)+'</small></div><span class="activity-state '+r.state+'">'+(r.state==="ok"?"OK":r.state==="bad"?"ERRO":"ATENÇÃO")+'</span></div>').join("");
}
function renderReadiness(){
  const el=$("readiness");if(!el)return;
  const ext=S.status?.updated_at&&Date.now()-new Date(S.status.updated_at).getTime()<90000;
  const issues=[];
  const hf=hezilexMarketFeed();
  if(!hf?.candles?.length)issues.push(["Feed de mercado","Aguardando Hezilex local","warn"]);
  if(!ext)issues.push(["Agent local","Abrir o MoedaVerde Agent","warn"]);

  const fs=S.feedState||{};
  if(fs.kind==="daily_limit"){
    issues.push(["Feed de mercado","Cota de hoje esgotada · retoma sozinho","info"]);
  }else if(fs.kind==="error"){
    issues.push(["Feed de mercado",String(fs.message||"Falha no feed").slice(0,70),"warn"]);
  }

  if(!issues.length){
    el.innerHTML='<div class="no-action-needed"><i></i><div><b>Nenhuma ação necessária</b><small>O MoedaVerde continua aprendendo sozinho.</small></div></div>';
    return;
  }
  el.innerHTML='<div class="ready-list">'+issues.map(([name,state,severity])=>'<div class="ready-row '+severity+'"><i></i><span>'+esc(name)+'</span><b>'+esc(state)+'</b></div>').join("")+'</div>';
}
function todayTrades(){const d=localDayKey(new Date());return S.trades.filter(x=>localDayKey(x.opened_at)===d)}
function consecutiveLosses(rows){let n=0;for(const x of rows){if(Number(x.pnl||0)<0||String(x.result).toUpperCase()==="LOSS")n++;else break}return n}
function table(rows,heads,map){if(!rows.length)return'<div class="empty">Sem dados ainda.</div>';return'<table class="table"><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+map(r).map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
function dir(v){const x=String(v||"").toUpperCase();return'<b class="'+(x==="BUY"?"buy":x==="SELL"?"sell":"hold")+'">'+esc(x||"—")+'</b>'}
function pct(v){const n=Number(v);return Number.isFinite(n)?(n*100).toFixed(1)+"%":"—"}
function money(v){const n=Number(v);return Number.isFinite(n)?n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"}):"R$ —"}
function esc(v){return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]))}
function symbolMatchesPlatform(symbol,current){
  const a=compact(symbol),b=compact(current);
  const aliases={"BTCUSD":["BTCUSD","BITCOIN","BTC"],"ETHUSD":["ETHUSD","ETHEREUM","ETH"]};
  return a===b||(aliases[a]||[]).includes(b);
}
function compact(s){return String(s).replace(/[^A-Z0-9]/gi,"").toUpperCase()}

function toast(title,message="",type="success"){
  const root=$("toastRoot");if(!root)return;
  const el=document.createElement("div");
  el.className="toast "+(type||"");
  const icon=type==="error"?"!":type==="warn"?"•":"✓";
  el.innerHTML='<div class="toast-icon">'+icon+'</div><div><strong>'+esc(title)+'</strong><p>'+esc(message)+'</p></div><button class="toast-close" aria-label="Fechar">×</button>';
  const close=()=>{el.style.opacity="0";el.style.transform="translateY(8px)";setTimeout(()=>el.remove(),180)};
  el.querySelector(".toast-close").onclick=close;
  root.appendChild(el);
  setTimeout(close,5000);
}
