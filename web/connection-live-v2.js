import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "./config.js";

const sb=createClient(CONFIG.supabaseUrl,CONFIG.publishableKey,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}
});

let currentFingerprint="";
let currentUserId=null;
let confirmId=null;
let poll=null;
let channel=null;

boot();

async function boot(){
  const {data:{session}}=await sb.auth.getSession();
  currentUserId=session?.user?.id||null;
  if(!currentUserId)return;

  document.addEventListener("click",handleRemove,true);

  try{
    channel=sb.channel("mv-connection-live-v2")
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_installations"},()=>refreshConnection(true))
      .on("postgres_changes",{event:"*",schema:"public",table:"mv_extension_status"},()=>refreshConnection(true))
      .subscribe();
  }catch{}

  await refreshConnection(true);
  poll=setInterval(()=>refreshConnection(false),2000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshConnection(true)});
  window.addEventListener("online",()=>refreshConnection(true));
}

async function refreshConnection(force=false){
  if(!currentUserId)return;
  const {data:rows,error}=await sb.from("mv_installations")
    .select("install_id,label,platform,active,claimed_at,last_seen_at")
    .eq("user_id",currentUserId)
    .order("active",{ascending:false})
    .order("claimed_at",{ascending:false});
  if(error)return;

  const list=(rows||[]).filter(x=>x.platform!=="cloud");
  const active=list.find(x=>x.active&&x.platform==="hezilex")||list.find(x=>x.active)||null;
  let status=null;

  if(active){
    const st=await sb.from("mv_extension_status")
      .select("install_id,running,is_demo,expiry_minutes,current_symbol,balance,updated_at,last_message,metadata")
      .eq("install_id",active.install_id)
      .maybeSingle();
    status=st.data||null;
  }

  const fp=JSON.stringify({
    list:list.map(x=>[x.install_id,x.active,x.last_seen_at]),
    status:status?[status.install_id,status.updated_at,status.running,status.is_demo,status.expiry_minutes,status.current_symbol,status.balance]:null
  });
  if(!force&&fp===currentFingerprint)return;
  currentFingerprint=fp;
  renderTop(active,status);
  renderInstallations(list,active,status);
}

function renderTop(active,status){
  const pill=document.getElementById("bridgePill");
  if(!pill)return;
  const age=status?.updated_at?Date.now()-new Date(status.updated_at).getTime():Infinity;
  const online=!!active&&age<45000;
  const client=String(status?.metadata?.client_type||"extension").toLowerCase();
  const label=client==="agent"?"AGENT":"EXTENSÃO";
  pill.textContent=online?(label+" ONLINE"):(label+" OFFLINE");
  pill.className="pill "+(online?"ok":"warn");
}

function renderInstallations(list,active,status){
  const root=document.getElementById("installations");
  if(!root)return;
  if(!list.length){
    root.innerHTML='<div class="empty">Nenhuma extensão vinculada.</div>';
    return;
  }

  root.innerHTML=list.map(x=>{
    const isActive=!!active&&active.install_id===x.install_id&&x.active;
    const live=isActive&&status?.updated_at&&Date.now()-new Date(status.updated_at).getTime()<45000;
    const seen=x.last_seen_at?ageText(Date.now()-new Date(x.last_seen_at).getTime()):"sem sincronização";
    const client=String(status?.metadata?.client_type||"extension").toLowerCase();
    const clientLabel=isActive?(client==="agent"?"AGENT":"EXTENSÃO"):"";
    const state=isActive?(live?(clientLabel+" · ONLINE"):(clientLabel+" · AGUARDANDO SYNC")):"INATIVA";
    return '<div class="install '+(isActive?"install-active":"install-inactive")+'">'+
      '<div class="install-head"><div><b>'+esc(x.label||"MoedaVerde")+'</b>'+
      '<span class="install-state '+(isActive&&live?"ok":"muted")+'">'+state+'</span></div>'+
      '<button class="install-remove" data-live-remove="'+escAttr(x.install_id)+'">'+
      (confirmId===x.install_id?"Confirmar remoção":"Remover")+'</button></div>'+
      '<small class="install-id">'+esc(x.install_id)+'</small>'+
      '<small>'+(isActive?"Ponte principal do cérebro":"Não usada pelo site")+' · '+esc(seen)+'</small>'+
      (isActive&&status?'<small>'+(status.is_demo?"DEMO":"Conta não confirmada")+' · '+(status.expiry_minutes||"—")+' min · '+esc(status.current_symbol||"sem ativo")+'</small>':"")+
      '</div>';
  }).join("");
}

async function handleRemove(e){
  const btn=e.target.closest("[data-live-remove],[data-remove-install]");
  if(!btn)return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  const id=btn.getAttribute("data-live-remove")||btn.getAttribute("data-remove-install");
  if(!id)return;

  if(confirmId!==id){
    confirmId=id;
    await refreshConnection(true);
    setTimeout(()=>{if(confirmId===id){confirmId=null;refreshConnection(true)}},5000);
    return;
  }

  confirmId=null;
  btn.disabled=true;
  btn.textContent="Revogando…";

  try{
    const accessToken=await freshAccessToken();

    const response=await fetch(CONFIG.bridgeUrl,{
      method:"POST",
      mode:"cors",
      cache:"no-store",
      headers:{
        "Content-Type":"application/json",
        "apikey":CONFIG.publishableKey,
        "Authorization":"Bearer "+accessToken
      },
      body:JSON.stringify({action:"revoke",install_id:id})
    });

    let payload={};
    try{payload=await response.json()}catch{}

    if(!response.ok||payload?.error){
      throw new Error(payload?.error||("Erro HTTP "+response.status));
    }

    currentFingerprint="";
    renderOptimisticRemoval(id);
    showToast("Instalação removida","Vínculo revogado no backend. Ela não pode reaparecer sozinha.","success");
    await refreshConnection(true);
    setTimeout(()=>refreshConnection(true),700);
  }catch(error){
    btn.disabled=false;
    btn.textContent="Remover";
    showToast("Não foi possível remover",error?.message||String(error),"error");
    await refreshConnection(true);
  }
}

function renderOptimisticRemoval(id){
  document.querySelectorAll("[data-live-remove],[data-remove-install]").forEach(btn=>{
    const bid=btn.getAttribute("data-live-remove")||btn.getAttribute("data-remove-install");
    if(bid===id)btn.closest(".install")?.remove();
  });
}

function showToast(title,message,type){
  const root=document.getElementById("toastRoot");if(!root)return;
  const el=document.createElement("div");
  el.className="toast "+(type==="error"?"error":"");
  el.innerHTML='<div class="toast-icon">'+(type==="error"?"!":"✓")+'</div><div><strong>'+esc(title)+'</strong><p>'+esc(message)+'</p></div><button class="toast-close">×</button>';
  const close=()=>el.remove();
  el.querySelector(".toast-close").onclick=close;
  root.appendChild(el);
  setTimeout(close,4800);
}

function ageText(ms){
  const s=Math.max(0,Math.floor(ms/1000));
  if(s<5)return"agora";
  if(s<60)return"há "+s+"s";
  const m=Math.floor(s/60);if(m<60)return"há "+m+" min";
  return"há "+Math.floor(m/60)+"h";
}
async function freshAccessToken(){
  let {data:{session},error}=await sb.auth.getSession();
  if(error)throw error;
  if(!session)throw new Error("Sua sessão expirou. Entre novamente.");
  const expiresAt=Number(session.expires_at||0)*1000;
  if(expiresAt&&expiresAt<Date.now()+60000){
    const refreshed=await sb.auth.refreshSession();
    if(refreshed.error||!refreshed.data?.session)throw refreshed.error||new Error("Não foi possível renovar sua sessão.");
    session=refreshed.data.session;
  }
  return session.access_token;
}
function esc(v){return String(v??"").replace(/[&<>"]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]))}
function escAttr(v){return esc(v)}
