import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "./config.js";

const sb=createClient(CONFIG.supabaseUrl,CONFIG.publishableKey,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}
});

let installation=null;
let status=null;
let userId=null;
let busy=false;

const $=id=>document.getElementById(id);

boot();

async function boot(){
  const {data:{session}}=await sb.auth.getSession();
  userId=session?.user?.id||null;
  if(!userId)return;

  document.addEventListener("click",handleControlClick,true);
  await refreshState();
  setInterval(()=>{ if(!document.hidden) refreshState(); },2000);
  document.addEventListener("visibilitychange",()=>{ if(!document.hidden) refreshState(); });
  window.addEventListener("online",refreshState);

  try{
    sb.channel("mv-agent-controls-live")
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_extension_status"},()=>refreshState())
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_commands"},()=>refreshState())
      .subscribe();
  }catch{}
}

async function refreshState(){
  try{
    const [ins,set]=await Promise.all([
      sb.from("mv_installations")
        .select("install_id,platform,active")
        .eq("user_id",userId)
        .eq("active",true)
        .order("claimed_at",{ascending:false})
        .limit(20),
      sb.from("mv_settings")
        .select("symbols")
        .eq("user_id",userId)
        .maybeSingle()
    ]);

    const rows=ins.data||[];
    installation=rows.find(x=>x.platform==="hezilex")||rows[0]||null;

    if(installation){
      const st=await sb.from("mv_extension_status")
        .select("running,is_demo,expiry_minutes,current_symbol,balance,metadata,updated_at")
        .eq("install_id",installation.install_id)
        .maybeSingle();
      status=st.data||null;
    }else{
      status=null;
    }

    const platformAvailable=Array.isArray(status?.metadata?.availableSymbols)?status.metadata.availableSymbols:[];
    fillSymbols(platformAvailable.length?platformAvailable:(set.data?.symbols||[]));
    render();
  }catch(e){
    console.warn("agent controls refresh",e);
  }
}

function fillSymbols(symbols){
  const el=$("agentAssetSymbol");
  if(!el)return;
  const values=[...new Set((symbols?.length?symbols:["BTC/USD","ETH/USD","EUR/USD","GBP/USD","USD/JPY","EUR/JPY","XAU/USD","XAG/USD"]).map(String))];
  const cur=el.value;
  el.innerHTML=values.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join("");
  if(values.includes(cur))el.value=cur;
  else if(values.includes("ETH/USD"))el.value="ETH/USD";
}

function render(){
  const armed=!!status?.running;
  const safe=!!status?.is_demo&&Number(status?.expiry_minutes||0)===5;
  const arm=$("armAgent"),disarm=$("disarmAgent"),sw=$("switchAgentAsset"),state=$("agentExecutionState");
  if(arm)arm.disabled=busy||armed||!safe||!installation;
  if(disarm)disarm.disabled=busy||!armed||!installation;
  if(sw)sw.disabled=busy||armed||!safe||!installation;
  if(state)state.textContent=armed?"ARMADO":"PARADO";
}

async function handleControlClick(e){
  const btn=e.target.closest("#armAgent,#disarmAgent,#switchAgentAsset");
  if(!btn)return;

  // This dedicated controller owns these buttons so stale app.js code cannot
  // create duplicate or conflicting commands.
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  if(busy)return;
  busy=true;
  render();

  try{
    await refreshState();
    if(!installation)throw new Error("Agent não vinculado.");

    if(btn.id==="armAgent"){
      requireDemo5m();
      await send("START_DEMO");
      feedback(btn,"Enviado ✓","Armar Agent DEMO");
    }else if(btn.id==="disarmAgent"){
      await send("STOP_DEMO");
      feedback(btn,"Enviado ✓","Desarmar Agent");
    }else if(btn.id==="switchAgentAsset"){
      if(status?.running)throw new Error("Desarme o Agent antes de trocar o ativo.");
      requireDemo5m();
      const symbol=$("agentAssetSymbol")?.value||"";
      if(!symbol)throw new Error("Escolha um ativo.");
      await send("SWITCH_ASSET",{symbol});
      feedback(btn,"Comando enviado ✓","Trocar ativo na Hezilex");
    }

    setTimeout(refreshState,700);
    setTimeout(refreshState,2200);
  }catch(err){
    feedback(btn,"ERRO","Tentar novamente");
    showMessage(err?.message||String(err),true);
  }finally{
    busy=false;
    render();
  }
}

function requireDemo5m(){
  if(!status?.is_demo)throw new Error("Conta DEMO não confirmada.");
  if(Number(status?.expiry_minutes||0)!==5)throw new Error("Expiração precisa estar em 5 minutos.");
}

async function send(command_type,extra={}){
  const {error}=await sb.from("mv_commands").insert({
    user_id:userId,
    install_id:installation.install_id,
    command_type,
    ...extra
  });
  if(error)throw error;
  showMessage(command_type==="SWITCH_ASSET"?"Troca de ativo enviada ao Agent.":"Comando enviado ao Agent.");
}

function feedback(btn,now,later){
  if(!btn)return;
  const original=later||btn.textContent;
  btn.textContent=now;
  setTimeout(()=>{ if(btn)btn.textContent=original; },1800);
}

function showMessage(message,isError=false){
  const root=document.getElementById("toastRoot");
  if(!root)return;
  const el=document.createElement("div");
  el.className="toast "+(isError?"error":"");
  el.innerHTML='<div class="toast-icon">'+(isError?"!":"✓")+'</div><div><strong>'+(isError?"Erro":"Agent")+'</strong><p>'+esc(message)+'</p></div>';
  root.appendChild(el);
  setTimeout(()=>el.remove(),3500);
}

function esc(v){
  return String(v??"").replace(/[&<>"]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
}
