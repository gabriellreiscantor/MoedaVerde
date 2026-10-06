import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "./config.js";
import { fetchCandles, analyze, candleQuality } from "./engine.js?v=20261005-2038";

const sb=createClient(CONFIG.supabaseUrl,CONFIG.publishableKey);
const $=id=>document.getElementById(id);
const S={session:null,settings:null,installation:null,installations:[],status:null,calibrations:[],predictions:[],outcomes:[],trades:[],decisions:[],models:[],ranking:[],release:null,timer:null,cursor:0,chartCache:new Map(),engineBusy:false,healthTimer:null,fullRefreshTimer:null,uiTimer:null,lastHealthAt:0,lastMarketAt:null,marketAudit:null,lastScanAt:null,lastScanBatch:[],nextScanAt:null,chartTf:5,activity:[],removeConfirm:null,liveChannel:null,versionTimer:null,releaseTimer:null,operateConfirmUntil:0};
const titles={dashboard:["Visão geral","Estado do laboratório em tempo real"],opportunities:["Oportunidades","Previsões recentes para +5 minutos"],models:["Aprendizado","Champion, Challengers e calibração histórica"],journal:["Diário","Operações DEMO sincronizadas"],connection:["Conexão","Vincule o Agent ou a extensão MoedaVerde"],settings:["Configurações","Meta, risco e universo do scanner"]};
const APP_BUILD="20261005-2219";

boot();
async function boot(){
  bind();
  await loadLatestRelease().catch(()=>{});
  const {data}=await sb.auth.getSession(); S.session=data.session;
  if(S.session){showApp();await bootstrap()}else showAuth();
  sb.auth.onAuthStateChange(async(_,session)=>{S.session=session;if(session){showApp();await bootstrap()}else{stopAutoRefresh();showAuth()}});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&S.session){healthRefresh(true);refresh(false)}});
  window.addEventListener("online",()=>{if(S.session){healthRefresh(true);refresh(false)}});

}
function bind(){
  $("authForm").onsubmit=authSubmit;$("logout").onclick=()=>sb.auth.signOut();
  $("togglePassword").onclick=togglePasswordVisibility;
  document.querySelectorAll(".nav").forEach(b=>b.onclick=()=>go(b.dataset.page));
  document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>go(b.dataset.go));
  $("settingsForm").onsubmit=saveSettings;$("claimForm").onsubmit=claimExtension;
  $("installations").onclick=handleInstallationAction;
  $("start").onclick=()=>startCentral();$("stop").onclick=()=>stopCentral();$("scan").onclick=()=>scan(true);
  $("armAgent").onclick=()=>armAgent();$("disarmAgent").onclick=()=>disarmAgent();$("switchAgentAsset").onclick=()=>switchAgentAsset();
  if($("testBuyDemo"))$("testBuyDemo").onclick=()=>manualDemoTrade("BUY");
  if($("testSellDemo"))$("testSellDemo").onclick=()=>manualDemoTrade("SELL");
  if($("startOperate"))$("startOperate").onclick=()=>startOperating();
  if($("stopOperate"))$("stopOperate").onclick=()=>stopOperating();
  if($("unlockDemoAuto"))$("unlockDemoAuto").onclick=()=>toggleDemoAuto();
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
function showAuth(){$("auth").classList.remove("hidden");$("app").classList.add("hidden");renderRelease()}
function showApp(){$("auth").classList.add("hidden");$("app").classList.remove("hidden");$("userEmail").textContent=S.session?.user?.email||"";renderRelease()}
function go(page){
  document.querySelectorAll(".nav").forEach(x=>x.classList.toggle("active",x.dataset.page===page));
  document.querySelectorAll(".page").forEach(x=>x.classList.remove("active"));
  $("page-"+page).classList.add("active");
  $("title").textContent=titles[page][0];$("subtitle").textContent=titles[page][1];
  renderPage(page);
}
async function bootstrap(){
  sessionStorage.removeItem("mv_demo_auto_session");
  S.operateConfirmUntil=0;
  S.settings=readCachedSettings();
  render();
  ensureProfile().catch(()=>{});
  await refresh(false);
  if(S.settings?.operating_mode==="DEMO_AUTO"){
    S.settings.operating_mode="SIMULATION";
    sb.from("mv_settings").update({operating_mode:"SIMULATION",updated_at:new Date().toISOString()}).eq("user_id",S.session.user.id).then(()=>{});
  }
  startAutoRefresh();
  loadLatestRelease().catch(()=>{});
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
      .select("daily_target,daily_stop,max_consecutive_losses,max_trades_per_day,min_probability,min_margin,scan_interval_seconds,assets_per_round,symbols,operating_enabled,operating_mode,updated_at")
      .eq("user_id",uid).maybeSingle(),
    sb.from("mv_installations")
      .select("install_id,label,platform,active,claimed_at,last_seen_at")
      .eq("user_id",uid).order("active",{ascending:false}).order("claimed_at",{ascending:false}).limit(20)
  ]);

  S.settings=set.data||S.settings||defaults();
  cacheSettings(S.settings);
  S.installations=(ins.data||[]).filter(x=>x.platform!=="cloud");
  S.installation=S.installations.find(x=>x.active&&x.platform==="hezilex")||S.installations.find(x=>x.active)||null;

  if(S.installation){
    const st=await sb.from("mv_extension_status")
      .select("running,is_demo,expiry_minutes,current_symbol,balance,metadata,updated_at")
      .eq("install_id",S.installation.install_id).maybeSingle();
    S.status=st.data||null;
  }else S.status=null;

  render();

  // Secondary/history data loads after the useful UI is already visible.
  const [mods,preds,outs,trades,cals,decisions]=await Promise.all([
    sb.from("mv_model_registry")
      .select("model_key,name,family,slot,version,enabled,promoted_at")
      .eq("enabled",true).order("slot",{ascending:true}),
    sb.from("lab_predictions")
      .select("client_event_id,symbol,model_key,direction,confidence_score,buy_score,sell_score,calibrated_probability,regime,predicted_at,expires_at,entry_price")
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

  S.models=mods.data||[];
  S.predictions=preds.data||[];
  S.outcomes=outs.data||[];
  S.trades=trades.data||[];
  S.calibrations=cals.data||[];
  S.decisions=decisions.data||[];
  render();
}
function startAutoRefresh(){
  stopAutoRefresh();
  healthRefresh(true);
  S.healthTimer=setInterval(()=>healthRefresh(false),3000);
  S.fullRefreshTimer=setInterval(()=>{if(!document.hidden)refresh(false)},30000);
  S.uiTimer=setInterval(()=>{renderControlState();renderActivity();renderReadiness();renderHealth()},1000);
  S.versionTimer=setInterval(()=>checkForAppUpdate(),15000);
  S.releaseTimer=setInterval(()=>loadLatestRelease().catch(()=>{}),60000);
  checkForAppUpdate();
  loadLatestRelease().catch(()=>{});
  try{
    S.liveChannel=sb.channel("mv-dashboard-live")
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_extension_status"},payload=>{
        const row=payload?.new;
        if(row&&S.installation&&row.install_id===S.installation.install_id){
          S.status={...(S.status||{}),...row};
          renderLiveState();
        }
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_commands"},()=>healthRefresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_installations"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_demo_actions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_trade_decisions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_predictions"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"lab_prediction_outcomes"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_settings"},()=>refresh(false))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_agent_releases"},()=>loadLatestRelease().catch(()=>{}))
      .subscribe();
  }catch(e){console.warn("realtime",e)}
}
function stopAutoRefresh(){
  if(S.healthTimer)clearInterval(S.healthTimer);
  if(S.fullRefreshTimer)clearInterval(S.fullRefreshTimer);
  if(S.uiTimer)clearInterval(S.uiTimer);
  if(S.versionTimer)clearInterval(S.versionTimer);
  if(S.releaseTimer)clearInterval(S.releaseTimer);
  if(S.liveChannel){try{sb.removeChannel(S.liveChannel)}catch{}}
  S.healthTimer=null;S.fullRefreshTimer=null;S.uiTimer=null;S.versionTimer=null;S.releaseTimer=null;S.liveChannel=null;
}
async function loadLatestRelease(){
  const {data,error}=await sb.from("mv_agent_releases")
    .select("version,channel,platform,download_url,sha256,size_bytes,notes,mandatory,published_at")
    .eq("active",true)
    .eq("channel","stable")
    .eq("platform","windows-x64")
    .order("published_at",{ascending:false})
    .limit(1)
    .maybeSingle();
  if(error)throw error;
  S.release=data||null;
  renderRelease();
}
function safeReleaseUrl(value){
  try{
    const u=new URL(String(value||""));
    return u.protocol==="https:"&&u.hostname==="orobapuvftxknyxtouks.supabase.co"&&u.pathname.startsWith("/storage/v1/object/public/mv-agent-releases/")?u.toString():null;
  }catch{return null}
}
function fileSize(bytes){
  const n=Number(bytes);
  if(!Number.isFinite(n)||n<=0)return"—";
  if(n>=1024*1024)return(n/1024/1024).toFixed(1).replace(".",",")+" MB";
  return(n/1024).toFixed(0)+" KB";
}
function renderRelease(){
  const r=S.release,url=safeReleaseUrl(r?.download_url),enabled=!!(r&&url);
  const version=r?.version?"v"+r.version:"—";
  if($("releaseVersion"))$("releaseVersion").textContent=version;
  if($("releaseSize"))$("releaseSize").textContent=fileSize(r?.size_bytes);
  if($("releaseDate"))$("releaseDate").textContent=r?.published_at?new Date(r.published_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"—";
  if($("releaseSha"))$("releaseSha").textContent=r?.sha256?String(r.sha256).slice(0,12)+"…":"—";
  if($("releaseNotes"))$("releaseNotes").textContent=r?.notes||"O mesmo release alimenta o download do site e o auto-update do aplicativo.";
  if($("sidebarReleaseVersion"))$("sidebarReleaseVersion").textContent=enabled?"MoedaVerde "+version:"MoedaVerde Windows";
  if($("sidebarReleaseMeta"))$("sidebarReleaseMeta").textContent=enabled?(fileSize(r.size_bytes)+" · Windows x64 · stable"):"versão estável indisponível";
  for(const id of ["releaseDownload","sidebarDownload","authDownload"]){
    const el=$(id);if(!el)continue;
    if(enabled){
      el.href=url;
      el.removeAttribute("aria-disabled");
      el.classList.remove("disabled");
      el.setAttribute("data-release-version",r.version);
      el.onclick=()=>pushActivity("release","Download do desktop","MoedaVerde v"+r.version+" · Windows x64","ok");
    }else{
      el.href="#";
      el.setAttribute("aria-disabled","true");
      el.classList.add("disabled");
      el.onclick=e=>e.preventDefault();
    }
  }
}

async function checkForAppUpdate(){
  try{
    const r=await fetch("./version.json?t="+Date.now(),{cache:"no-store"});
    if(!r.ok)return;
    const j=await r.json();
    const target=String(j?.build||"").trim();
    if(!target||target===APP_BUILD){
      sessionStorage.removeItem("mv_web_reload_target");
      return;
    }

    const u=new URL(location.href);
    const currentParam=u.searchParams.get("v");
    const attempted=sessionStorage.getItem("mv_web_reload_target");

    // Never enter a reload loop if Vercel temporarily serves files from
    // different deployments. One automatic reload per target build is enough.
    if(currentParam===target||attempted===target){
      console.warn("MoedaVerde: build mismatch after reload; waiting for deploy convergence.",{app:APP_BUILD,target});
      return;
    }

    sessionStorage.setItem("mv_web_reload_target",target);
    u.searchParams.set("v",target);
    location.replace(u.toString());
  }catch(e){
    console.warn("MoedaVerde: version check failed",e);
  }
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
}
async function healthRefresh(forceChart=false){
  if(!S.session||document.hidden)return;
  S.lastHealthAt=Date.now();
  try{
    if(S.installation){
      const {data:st}=await sb.from("mv_extension_status")
        .select("running,is_demo,expiry_minutes,current_symbol,balance,metadata,updated_at")
        .eq("install_id",S.installation.install_id).maybeSingle();
      if(st)S.status=st;
    }
    const symbol=$("chartSymbol")?.value||S.settings?.symbols?.[0];
    if(symbol&&$("page-dashboard")?.classList.contains("active")){
      await drawChart(forceChart||false,true);
    }
    renderLiveState();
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
  $("autoPill").textContent="AUTO · AO VIVO";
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
  if($("resolved"))$("resolved").textContent=S.outcomes.length;
  if($("pending"))$("pending").textContent=Math.max(0,S.predictions.length-S.outcomes.length)+" pend.";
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
  const x=S.settings||defaults();["daily_target","daily_stop","min_probability","min_margin","max_consecutive_losses","max_trades_per_day","scan_interval_seconds","assets_per_round"].forEach(k=>$(k).value=x[k]??"");
  $("symbols").value=(x.symbols||[]).join("\n");$("tdKey").value=localStorage.getItem("mv_td_key")||"";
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
  if(!rows.length){el.innerHTML='<div class="empty">Nenhuma extensão vinculada.</div>';return}
  const cal=S.calibrations.find(x=>x.platform_key==="hezilex"&&x.page_key==="traderoom");
  const count=cal?Number(cal.metadata?.selector_count||0):0;
  const cloud=cal?`Calibração cloud r${cal.revision} · ${count}/8`:"Calibração cloud aguardando primeira sincronização";
  el.innerHTML=rows.map(x=>{
    const active=!!x.active&&S.installation?.install_id===x.install_id;
    const last=x.last_seen_at?humanAge(Date.now()-new Date(x.last_seen_at).getTime()):"sem atividade recente";
    return `<div class="install ${active?"install-active":"install-inactive"}">
      <div class="install-head">
        <div><b>${esc(x.label||"MoedaVerde")}</b><span class="install-state ${active?"ok":"muted"}">${active?"ATIVA":"INATIVA"}</span></div>
        <button class="install-remove" data-remove-install="${esc(x.install_id)}">${S.removeConfirm===x.install_id?"Confirmar remoção":"Remover"}</button>
      </div>
      <small class="install-id">${esc(x.install_id)}</small>
      <small>${active?"Sincronização principal do site":"Não é usada pelo site"} · ${esc(last)}</small>
      <small>${esc(cloud)}</small>
    </div>`;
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
function renderPredictions(){
  const rows=S.ranking.length?S.ranking:S.predictions.slice(0,20).map(p=>({symbol:p.symbol,direction:p.direction,prob:Number(p.calibrated_probability||p.confidence_score||0),margin:Math.round(Math.abs(Number(p.buy_score||50)-Number(p.sell_score||50))),regime:p.regime,model:p.model_key}));
  const html=table(rows.slice(0,20),["Ativo","Direção","Prob.","Margem","Regime","Modelo"],r=>[r.symbol,dir(r.direction),pct(r.prob),r.margin??"—",r.regime||"—",r.model||"—"]);
  $("oppsTable").innerHTML=html;$("topOpps").innerHTML=table(rows.slice(0,5),["Ativo","Sinal","Prob.","Regime"],r=>[r.symbol,dir(r.direction),pct(r.prob),r.regime||"—"]);
}
function renderModels(){
  const stats=modelStats();
  const rows=(S.models.length?S.models:[{model_key:"trend_momentum",name:"Trend Momentum",slot:"champion"},{model_key:"mean_reversion",name:"Mean Reversion",slot:"challenger"},{model_key:"breakout",name:"Breakout",slot:"challenger"},{model_key:"ensemble",name:"Ensemble",slot:"challenger"}]).map(m=>({...m,...(stats[m.model_key]||{})}));
  $("modelsTable").innerHTML=table(rows,["Modelo","Slot","n","Acerto"],r=>[r.name||r.model_key,r.slot,r.n||0,r.n?pct(r.acc):"—"]);
  $("modelSummary").innerHTML=rows.map(r=>`<div class="model"><div><b>${esc(r.name||r.model_key)}</b><small>${r.n||0} resultados</small></div><div><span class="tag">${esc(r.slot)}</span><div class="score">${r.n?pct(r.acc):"—"}</div></div></div>`).join("");
  const total=Object.values(stats).reduce((a,x)=>a+x.n,0),wins=Object.values(stats).reduce((a,x)=>a+x.w,0);$("modelStats").innerHTML=`<p><strong>${total}</strong> resultados avaliados</p><p>Acerto agregado: <strong>${total?pct(wins/total):"—"}</strong></p><p class="muted">Acurácia histórica não é garantia de resultado futuro.</p>`;
}
function modelStats(){const o={};for(const x of S.outcomes){const k=x.model_key;o[k]??={n:0,w:0,acc:0};o[k].n++;if(x.is_correct)o[k].w++}for(const x of Object.values(o))x.acc=(x.w+8)/(x.n+16);return o}
function renderJournal(){
  const rows=S.trades.slice(0,60);
  $("journalTable").innerHTML=table(rows,["Abertura","Ativo","Direção","Stake","Resultado","P/L","Saldo","Origem"],r=>{
    const result=r.result||"ABERTA";
    const balance=r.after_balance!=null?(money(r.before_balance)+" → "+money(r.after_balance)):(r.before_balance!=null?money(r.before_balance)+" → aguardando":"—");
    const source=String(r.metadata?.command_payload?.source||r.metadata?.source||"DEMO");
    const origin=source.includes("manual")?"TESTE MANUAL":source.includes("operate")?"MODO OPERAR":"DEMO";
    return [new Date(r.opened_at).toLocaleString("pt-BR"),r.symbol,dir(r.direction),r.stake!=null?money(r.stake):"—",result,moneySigned(r.pnl),balance,origin];
  });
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
  const symbol=$("chartSymbol")?.value;if(!symbol)return;
  const api=localStorage.getItem("mv_td_key");
  const cached=S.chartCache.get(symbol);
  let raw=null,observedAt=null,source="SNAPSHOT SUPABASE",currentPrice=null,direct=false,fetchedAt=null,errorText="";

  const shouldFetch=!!api&&(force||!cached||Date.now()-cached.at>30000);
  if(shouldFetch){
    try{
      raw=await fetchCandles(api,symbol,220);
      direct=true;source="TWELVE DATA · LIVE";fetchedAt=raw.meta?.fetchedAt||Date.now();
      const q=candleQuality(raw);
      observedAt=q.lastClosedTs||raw.at(-1)?.ts||null;
      currentPrice=Number(raw.at(-1)?.c);
      S.chartCache.set(symbol,{at:Date.now(),raw,observedAt,source,currentPrice,direct,fetchedAt});
    }catch(e){
      errorText=String(e?.message||e);
      console.warn("market direct feed",e);
    }
  }

  if(!raw&&cached&&Date.now()-cached.at<90000){
    ({raw,observedAt,source,currentPrice,direct,fetchedAt}=cached);
  }

  if(!raw){
    const {data}=await sb.from("lab_market_snapshots")
      .select("candles,observed_at,market_source,current_price")
      .eq("symbol",symbol).order("observed_at",{ascending:false}).limit(1).maybeSingle();
    raw=(data?.candles||[]).slice(-180).map(x=>({...x,closed:Number(x.ts)+60000<=Date.now()-1500}));
    observedAt=data?.observed_at?new Date(data.observed_at).getTime():null;
    source=String(data?.market_source||"").toLowerCase()==="twelvedata"?"TWELVE DATA · SNAPSHOT":"SNAPSHOT SUPABASE";
    currentPrice=Number(data?.current_price||raw.at(-1)?.c);
    direct=false;fetchedAt=Date.now();
    if(raw.length)S.chartCache.set(symbol,{at:Date.now(),raw,observedAt,source,currentPrice,direct,fetchedAt});
  }

  const quality=candleQuality(raw||[]);
  if(quality.lastClosedTs)S.lastMarketAt=quality.lastClosedTs;
  S.marketAudit={symbol,source,direct,fetchedAt,observedAt,quality,error:errorText};

  const candles=S.chartTf===5?aggregateCandles(raw||[],5):(raw||[]).slice(-95);
  const pred=S.predictions.find(p=>p.symbol===symbol);
  drawCandles($("chart"),candles,{prediction:pred,openTrade:openTradeInfo()});

  const ageLabel=quality.lastClosedTs?humanAge(Date.now()-quality.lastClosedTs):"sem candle fechado";
  $("chartMeta").textContent=(source||"MARKET DATA")+" · OHLC 1m · último fechado "+ageLabel;
  $("chartPrice").textContent=Number.isFinite(currentPrice)?formatPrice(currentPrice):"—";
  $("chartSignal").textContent=pred?(pred.direction+" · "+pct(Number(pred.calibrated_probability||pred.confidence_score||0))):"—";
  $("chartSignal").className=pred?(pred.direction==="BUY"?"signal-buy":pred.direction==="SELL"?"signal-sell":""):"";
  if($("chartSource"))$("chartSource").textContent=direct?"Twelve Data · direto":"Snapshot salvo";
  if($("chartClosedAt"))$("chartClosedAt").textContent=quality.lastClosedTs?new Date(quality.lastClosedTs).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"}):"—";
  if($("chartQuality")){$("chartQuality").textContent=quality.count?(quality.score+"%"):"—";$("chartQuality").className=quality.score>=90?"buy":quality.score>=70?"":"sell"}
  const aligned=symbolMatchesPlatform(symbol,S.status?.current_symbol);
  if($("chartSync"))$("chartSync").textContent=aligned?"Ativo alinhado com a Hezilex":"Feed e Hezilex em ativos diferentes";
  if($("chartDataWarning")){
    const gap=quality.missingBars?quality.missingBars+" candle(s) de 1m ausente(s).":"Sequência de 1m sem lacunas detectadas.";
    const fallback=direct?"Feed consultado diretamente no provedor.":"Exibindo o último snapshot salvo no Supabase.";
    $("chartDataWarning").textContent=gap+" "+fallback+" Não é espelhamento dos candles da Hezilex.";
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
  if(!already)pushActivity("central","Central iniciada","Scanner ligado; preparando primeira análise.","ok");
  if(!S.timer)schedule(already?1000:350);
  if(send)toast("Central ativa","O scanner está rodando. A execução DEMO continua separada e só opera se o Agent estiver ARMADO.","success");
  render();
}
async function stopCentral(){
  localStorage.setItem("mv_running","0");clearTimeout(S.timer);S.timer=null;S.nextScanAt=null;
  pushActivity("central","Central pausada","Scanner interrompido pelo usuário.","warn");
  toast("Central pausada","Nenhuma nova análise automática será iniciada.","warn");render();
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
async function scan(manual=false){
  if(S.engineBusy)return;S.engineBusy=true;
  try{
    if(!S.installation)throw new Error("Vincule a extensão primeiro.");
    const api=localStorage.getItem("mv_td_key");if(!api)throw new Error("Informe a API Twelve Data em Configurações.");
    const all=(S.settings.symbols||[]).map(s=>s.toUpperCase()),available=(S.status?.metadata?.platformAvailability?.available||S.status?.metadata?.availableSymbols||[]).map(s=>String(s).toUpperCase());
    const universe=available.length?all.filter(s=>available.some(a=>compact(a)===compact(s))):all;
    if(!universe.length)throw new Error("Nenhum ativo configurado está disponível na Hezilex agora.");
    const n=Math.max(1,Math.min(+S.settings.assets_per_round||2,universe.length)),batch=[];for(let i=0;i<n;i++)batch.push(universe[(S.cursor+i)%universe.length]);S.cursor=(S.cursor+n)%universe.length;
    S.lastScanBatch=[...batch];S.lastScanAt=Date.now();pushActivity("scan","Analisando mercado",batch.join(" · "),"ok");renderActivity();
    const analyses=[];for(const symbol of batch){try{const candles=await fetchCandles(api,symbol);const a=analyze(symbol,candles);if(!a.stale){await persistAnalysis(a);await resolveExpired(a);analyses.push(a);pushActivity("market",symbol+" analisado",formatPrice(a.price)+" · "+a.regime,"ok")}else pushActivity("market",symbol+" ignorado","Dados antigos para análise.","warn")}catch(e){console.warn(symbol,e);pushActivity("market",symbol+" falhou",String(e?.message||e),"bad")}}
    await refresh();S.ranking=rank(analyses);renderPredictions();if(S.ranking[0])await processOperatingDecision(S.ranking[0]);if(manual)await sendCommand("SCAN_NOW");
  }catch(e){pushActivity("error","Falha no scanner",e.message||String(e),"bad");toast("Não foi possível analisar",e.message||String(e),"error")}finally{S.engineBusy=false;if(localStorage.getItem("mv_running")==="1")schedule((+S.settings.scan_interval_seconds||65)*1000);render()}
}
async function persistAnalysis(a){
  const install=S.installation.install_id,now=new Date(),snapId=crypto.randomUUID(),predAt=now.toISOString(),expires=new Date(now.getTime()+300000).toISOString();
  await sb.from("lab_market_snapshots").insert({client_event_id:snapId,install_id:install,symbol:a.symbol,observed_at:predAt,current_price:a.price,market_source:"twelvedata",regime:a.regime,features:a.features,candles:a.candles.slice(-120)});
  const stats=modelStats();
  const champion=(S.models.find(x=>x.slot==="champion")||{model_key:"trend_momentum"}).model_key;
  const rows=a.models.map(m=>{const hist=stats[m.key],emp=hist?.acc??.5,w=Math.min(.65,(hist?.n||0)/150),prob=m.confidence*(1-w)+emp*w;return{client_event_id:crypto.randomUUID(),install_id:install,snapshot_client_event_id:snapId,symbol:a.symbol,model_key:m.key,model_slot:m.key===champion?"champion":"challenger",direction:m.direction,confidence_score:m.confidence,buy_score:m.buyScore,sell_score:m.sellScore,calibrated_probability:prob,regime:a.regime,reasons:[],entry_price:a.price,predicted_at:predAt,expires_at:expires}});
  await sb.from("lab_predictions").insert(rows);
}
async function resolveExpired(a){
  const now=new Date(),min=new Date(now.getTime()-12*60000).toISOString();
  const {data:preds}=await sb.from("lab_predictions").select("*").eq("symbol",a.symbol).lte("expires_at",now.toISOString()).gte("expires_at",min).order("expires_at",{ascending:false}).limit(20);
  if(!preds?.length)return;const ids=preds.map(x=>x.client_event_id),{data:done}=await sb.from("lab_prediction_outcomes").select("prediction_client_event_id").in("prediction_client_event_id",ids);const seen=new Set((done||[]).map(x=>x.prediction_client_event_id));
  const out=preds.filter(p=>!seen.has(p.client_event_id)&&Number.isFinite(Number(p.entry_price))).map(p=>{const entry=Number(p.entry_price),od=a.price>entry?"BUY":a.price<entry?"SELL":"FLAT";return{client_event_id:crypto.randomUUID(),install_id:p.install_id,prediction_client_event_id:p.client_event_id,symbol:p.symbol,model_key:p.model_key,predicted_direction:p.direction,outcome_direction:od,entry_price:entry,outcome_price:a.price,is_correct:od!=="FLAT"&&od===p.direction,resolved_at:now.toISOString()}});
  if(out.length)await sb.from("lab_prediction_outcomes").insert(out);
}
function rank(analyses){
  const stats=modelStats(),champion=(S.models.find(x=>x.slot==="champion")||{model_key:"trend_momentum"}).model_key;
  return analyses.map(a=>{const m=a.models.find(x=>x.key===champion)||a.best,h=stats[m.key],w=Math.min(.65,(h?.n||0)/150),prob=m.confidence*(1-w)+(h?.acc??.5)*w;return{symbol:a.symbol,direction:m.direction,prob,margin:m.margin,regime:a.regime,model:m.key,price:a.price,candles:a.candles}}).sort((a,b)=>(b.prob-.5)*100+b.margin/200-((a.prob-.5)*100+a.margin/200));
}
function agentOnline(){
  return !!S.status?.updated_at && Date.now()-new Date(S.status.updated_at).getTime()<30000;
}
function effectiveOperatingMode(){
  return sessionStorage.getItem("mv_demo_auto_session")==="1"?"DEMO_AUTO":"SIMULATION";
}
function openTradeInfo(){
  const fromStatus=S.status?.metadata?.openTrade;
  if(fromStatus?.id)return fromStatus;
  const row=S.trades.find(x=>!x.settled_at&&!x.result);
  return row?{id:row.client_event_id,symbol:row.symbol,direction:row.direction,openedAt:row.opened_at,expiresAt:row.expires_at}:null;
}
function operatingRiskState(){
  const t=todayTrades(),pnl=t.reduce((a,x)=>a+Number(x.pnl||0),0),losses=consecutiveLosses(t),open=openTradeInfo();
  return {
    pnl:Number(pnl.toFixed(4)),
    trades:t.length,
    consecutive_losses:losses,
    daily_target:Number(S.settings.daily_target||0),
    daily_stop:Number(S.settings.daily_stop||0),
    max_trades:Number(S.settings.max_trades_per_day||0),
    max_losses:Number(S.settings.max_consecutive_losses||0),
    open_trade:open||null
  };
}
function evaluateOpportunity(o){
  const risk=operatingRiskState(),reasons=[];
  if(!o)reasons.push("SEM_OPORTUNIDADE");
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
  if(!S.installation||!S.session)return null;
  const decision=evaluation.eligible?(mode==="DEMO_AUTO"?"EXECUTE_DEMO":"WOULD_TRADE"):"BLOCKED";
  const row={
    client_event_id:crypto.randomUUID(),
    user_id:S.session.user.id,
    install_id:S.installation.install_id,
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
    metadata:{source:"moedaverde_operate_v1",threshold_probability:Number(S.settings.min_probability),threshold_margin:Number(S.settings.min_margin)}
  };
  const {data,error}=await sb.from("mv_trade_decisions").insert(row).select("id,client_event_id,decision").single();
  if(error){console.warn("decision persist",error);return null}
  S.decisions.unshift({...row,...data,created_at:new Date().toISOString()});
  S.decisions=S.decisions.slice(0,100);
  renderOperatingMode();
  return {...row,...data};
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
    pushActivity("decision","SIMULAÇÃO: eu operaria",o.symbol+" · "+o.direction+" · "+pct(o.prob)+" · "+o.model,"ok");
    return;
  }

  if(!agentOnline()){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED","AGENT_OFFLINE",null);
    pushActivity("decision","DEMO AUTO bloqueado","Agent offline ou sync antigo.","bad");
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
    payload:{source:"moedaverde_operate",model:o.model,regime:o.regime,reference_price:o.price,decision_event_id:decision?.client_event_id||null}
  });
  if(cmd?.error){
    await markDecisionExecution(decision?.id,"EXECUTION_FAILED",cmd.error.message||String(cmd.error),null);
    pushActivity("decision","Falha ao executar DEMO",cmd.error.message||String(cmd.error),"bad");
    return;
  }
  const commandId=cmd?.data?.id||null;
  await markDecisionExecution(decision?.id,"EXECUTED_DEMO",null,commandId);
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
async function ensureActiveInstallation(){
  if(S.installation)return S.installation;
  if(!S.session)return null;
  const {data}=await sb.from("mv_installations")
    .select("install_id,label,platform,active,claimed_at,last_seen_at")
    .eq("user_id",S.session.user.id)
    .order("active",{ascending:false})
    .order("claimed_at",{ascending:false})
    .limit(20);
  S.installations=(data||[]).filter(x=>x.platform!=="cloud");
  S.installation=S.installations.find(x=>x.active&&x.platform==="hezilex")||S.installations.find(x=>x.active)||null;
  if(S.installation){
    const {data:st}=await sb.from("mv_extension_status").select("running,is_demo,expiry_minutes,current_symbol,balance,metadata,updated_at").eq("install_id",S.installation.install_id).maybeSingle();
    if(st)S.status=st;
  }
  return S.installation;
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
  await ensureActiveInstallation();
  if(!S.installation){toast("Agent não vinculado","Aguarde o Agent aparecer como conectado.","error");return}
  const {error}=await sb.from("mv_settings").update({operating_enabled:true,operating_mode:"SIMULATION",updated_at:new Date().toISOString()}).eq("user_id",S.session.user.id);
  if(error){toast("Não foi possível ativar",error.message,"error");return}
  S.settings.operating_enabled=true;S.settings.operating_mode="SIMULATION";
  sessionStorage.removeItem("mv_demo_auto_session");
  if(localStorage.getItem("mv_running")!=="1")await startCentral(false);
  pushActivity("decision","Modo Operar ativado","SIMULAÇÃO: decisões reais, nenhuma ordem enviada.","ok");
  toast("Modo Operar · SIMULAÇÃO","O cérebro decide e registra o que faria, sem clicar Comprar/Vender.","success");
  renderOperatingMode();renderControlState();
}
async function stopOperating(){
  sessionStorage.removeItem("mv_demo_auto_session");S.operateConfirmUntil=0;
  const {error}=await sb.from("mv_settings").update({operating_enabled:false,operating_mode:"SIMULATION",updated_at:new Date().toISOString()}).eq("user_id",S.session.user.id);
  if(error){toast("Não foi possível pausar",error.message,"error");return}
  S.settings.operating_enabled=false;S.settings.operating_mode="SIMULATION";
  pushActivity("decision","Modo Operar pausado","Scanner pode continuar, mas nenhuma decisão operacional será executada.","warn");
  toast("Modo Operar pausado","Nenhuma operação automática DEMO será enviada.","warn");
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
  if($("startOperate"))$("startOperate").disabled=enabled;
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
  if($("lastDecisionAt"))$("lastDecisionAt").textContent=d?.created_at?humanAge(Date.now()-new Date(d.created_at).getTime()):"—";
  const box=$("operateDecision");
  if(!box)return;
  if(!d){box.innerHTML='<div class="operate-empty"><b>Nenhuma decisão ainda</b><small>Ative a SIMULAÇÃO. O próximo scan registrará o que o cérebro faria, sem enviar ordem.</small></div>';return}
  const yes=d.decision==="WOULD_TRADE"||d.decision==="EXECUTE_DEMO"||d.decision==="EXECUTED_DEMO";
  const label=d.decision==="EXECUTED_DEMO"?"DEMO EXECUTADA":d.decision==="EXECUTION_FAILED"?"EXECUÇÃO BLOQUEADA":yes?"EU OPERARIA":"NÃO OPERARIA";
  const reason=humanDecisionReason(d.block_reason);
  box.innerHTML='<div class="operate-decision-top"><span class="operate-verdict '+(yes?"yes":"no")+'">'+esc(label)+'</span><span>'+esc(d.mode||"SIMULATION")+'</span></div>'+
    '<strong>'+esc(d.symbol)+' · '+esc(d.direction)+'</strong>'+
    '<div class="operate-decision-meta"><span>Prob. '+pct(Number(d.probability||0))+'</span><span>Margem '+esc(d.margin??"—")+'</span><span>Modelo '+esc(d.model_key||"—")+'</span><span>Regime '+esc(d.regime||"—")+'</span></div>'+
    '<small>'+esc(reason)+'</small>';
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
  $("scan").disabled=S.engineBusy;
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
  const p=S.predictions[0];if(p)rows.push({at:new Date(p.predicted_at).getTime(),icon:"AI",title:"Última previsão",detail:p.symbol+" · "+p.direction+" · "+pct(Number(p.calibrated_probability||p.confidence_score||0)),state:"ok"});
  rows.push(...S.activity.map(a=>({at:a.at,icon:a.type==="market"?"M":a.type==="scan"?"↻":a.type==="error"?"!":"C",title:a.title,detail:a.detail,state:a.state})));
  const unique=rows.sort((a,b)=>b.at-a.at).slice(0,6);
  el.innerHTML=unique.map(r=>'<div class="activity-row"><span class="activity-time">'+new Date(r.at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"})+'</span><span class="activity-icon">'+esc(r.icon)+'</span><div class="activity-copy"><b>'+esc(r.title)+'</b><small>'+esc(r.detail)+'</small></div><span class="activity-state '+r.state+'">'+(r.state==="ok"?"OK":r.state==="bad"?"ERRO":"ATENÇÃO")+'</span></div>').join("");
}
function renderReadiness(){
  const el=$("readiness");if(!el)return;
  const ext=S.status?.updated_at&&Date.now()-new Date(S.status.updated_at).getTime()<90000;
  const market=S.marketAudit?.quality?!!S.marketAudit.quality.fresh:(S.lastMarketAt&&Date.now()-S.lastMarketAt<180000);
  const cal=Number(S.status?.metadata?.calibrated||0)===8;
  const demo=!!S.status?.is_demo&&Number(S.status?.expiry_minutes||0)===5;
  const api=!!localStorage.getItem("mv_td_key");
  const scannerRunning=localStorage.getItem("mv_running")==="1";
  const operate=!!S.settings?.operating_enabled;
  const items=[
    ["Agent / ponte local",!!ext,ext?"online":"offline",ext?"ok":"bad"],
    ["Conta DEMO + 5 min",demo,demo?"protegida":"verificar",demo?"ok":"bad"],
    ["Calibração Hezilex",cal,cal?"8/8":"incompleta",cal?"ok":"bad"],
    ["Feed Twelve Data",api&&market,api?(market?"atual":"desatualizado"):"chave faltando",api&&market?"ok":api?"warn":"bad"],
    ["Scanner de mercado",scannerRunning,scannerRunning?"ativo":"pausado",scannerRunning?"ok":"warn"],
    ["Modo Operar",operate,operate?(effectiveOperatingMode()==="DEMO_AUTO"?"demo auto":"simulação"):"pausado",operate?"ok":"warn"]
  ];
  el.innerHTML='<div class="ready-list">'+items.map(([name,ok,state,severity])=>'<div class="ready-row '+severity+'"><i></i><span>'+esc(name)+'</span><b>'+esc(state)+'</b></div>').join("")+'</div>';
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
