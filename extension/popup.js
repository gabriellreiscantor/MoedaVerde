const $=id=>document.getElementById(id);
const CAL_KEYS=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay","assetSearch"];
let timer,last={};

init();
async function init(){
  bind();
  await refresh();
  timer=setInterval(refresh,10000);
}
function bind(){
  $("refreshBtn").onclick=()=>refresh(true);
  $("syncCloud").onclick=async()=>{busy($("syncCloud"),"Sincronizando…");const r=await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);done($("syncCloud"),"Sincronizar nuvem");show(r?.ok!==false?"Sincronização concluída.":"Não foi possível sincronizar.",r?.ok!==false?"ok":"bad");await refresh()};
  $("arm").onclick=()=>pageAction({type:"START"},"Execução DEMO armada.");
  $("stop").onclick=()=>pageAction({type:"STOP"},"Execução DEMO parada.");
  $("openHezilex").onclick=async()=>{await chrome.runtime.sendMessage({type:"MV_OPEN_HEZILEX"}).catch(()=>null);window.close()};
  $("validateCal").onclick=async()=>{
    busy($("validateCal"),"Validando…");
    const r=await page({type:"VALIDATE_CALIBRATION"});
    done($("validateCal"),"Validar calibração");
    if(r?.ok)show("Calibração validada.","ok");else show(r?.error||"Não consegui validar a calibração.","bad");
    await refresh();
  };
  $("copyId").onclick=()=>copyValue("installId","ID copiado.");
  $("copyToken").onclick=()=>copyValue("bridgeToken","Código copiado.");
  $("copyBoth").onclick=copyBoth;
  document.querySelectorAll("[data-cal]").forEach(b=>b.onclick=()=>startCalibration(b.dataset.cal));
}
async function refresh(manual=false){
  if(manual)busy($("refreshBtn"),"…");
  const [info,pageStatus]=await Promise.all([
    chrome.runtime.sendMessage({type:"GET_MV_BRIDGE_INFO"}).catch(()=>null),
    page({type:"GET_STATUS"})
  ]);
  if(manual)done($("refreshBtn"),"↻");
  const d=info?.data||{},h=d.health||{},p=pageStatus?.diagnostics||{};
  last={d,h,p,pageStatus};

  $("installId").value=d.installId||"";
  $("bridgeToken").value=d.bridgeToken||"";

  setState("centralState",h.claimed?"Conectada":h.ok?"Vincular":"Offline",h.claimed?"ok":h.ok?"warn":"bad");
  $("centralMeta").textContent=h.claimed?"Central reconheceu esta extensão":h.ok?"Copie os códigos abaixo para o site":"Sem resposta da nuvem";

  setState("hezilexState",pageStatus?.ok?"Conectada":"Offline",pageStatus?.ok?"ok":"bad");
  $("hezilexMeta").textContent=pageStatus?.ok?(p.currentSymbol?("Ativo atual: "+p.currentSymbol):"Traderoom encontrada"):"Abra a Traderoom da Hezilex";

  const demoOk=pageStatus?.ok&&p.demoConfirmed&&p.expiry5m;
  setState("demoState",demoOk?"DEMO · 5m":p.demoConfirmed?"Ajustar 5m":"Verificar",demoOk?"ok":"warn");
  $("demoMeta").textContent=demoOk?"Conta DEMO e expiração protegidas":p.demoConfirmed?"Defina expiração em 5 minutos":"Conta DEMO ainda não confirmada";

  renderCalibration(p.selectorStates||{},d.selectorKeys||[],pageStatus?.ok);

  const configured=Number(p.calibratedTotal||d.selectorCount||0);
  const states=p.selectorStates||{};
  const broken=Object.values(states).filter(x=>x?.status==="broken").length;
  const readyToArm=!!(h.claimed&&pageStatus?.ok&&p.demoConfirmed&&p.expiry5m&&configured===8&&!broken);
  $("arm").disabled=!readyToArm||!!pageStatus?.running;
  $("stop").disabled=!pageStatus?.running;
  $("openHezilex").style.display=pageStatus?.ok?"none":"block";

  if(pageStatus?.running){
    $("mainPill").textContent="ARMADO";$("mainPill").className="pill armed";
    $("arm").textContent="Execução DEMO armada";
  }else if(readyToArm){
    $("mainPill").textContent="PRONTO";$("mainPill").className="pill ready";
    $("arm").textContent="Armar execução DEMO";
  }else{
    $("mainPill").textContent="ATENÇÃO";$("mainPill").className="pill warn";
    $("arm").textContent="Armar execução DEMO";
  }

  const missing=[];
  if(!h.claimed)missing.push("vincular ao site");
  if(!pageStatus?.ok)missing.push("abrir Hezilex");
  if(pageStatus?.ok&&!p.demoConfirmed)missing.push("confirmar DEMO");
  if(pageStatus?.ok&&!p.expiry5m)missing.push("usar 5 min");
  if(configured<8)missing.push("completar calibração");
  if(broken)missing.push("corrigir calibração");
  $("armHelp").innerHTML=readyToArm?"Tudo certo. <strong>Você pode armar a execução DEMO.</strong>":"Falta: <strong>"+(missing.join(" · ")||"verificar status")+"</strong>.";

  const paired=!!h.claimed;
  $("pairReady").classList.toggle("show",paired);
  $("pairInstructions").style.display=paired?"none":"block";
  $("pairFields").style.display=paired?"none":"grid";
  $("pairSubtitle").textContent=paired?"Esta extensão já pertence à sua central.":"Faça isso somente uma vez.";
  $("pairBadge").textContent=paired?"CONECTADA":"1 VEZ";
}
function renderCalibration(states,keys,pageOnline){
  let configured=0,broken=0;
  document.querySelectorAll("[data-cal]").forEach(btn=>{
    const key=btn.dataset.cal;
    let st=states[key]?.status;
    if(!st)st=keys.includes(key)?(pageOnline?"ready":"ready"):"pending";
    if(st!=="pending")configured++;
    if(st==="broken")broken++;
    btn.classList.remove("ready","pending","broken");btn.classList.add(st);
    const label=st==="ready"?"Calibrado":st==="broken"?"Quebrado":"Pendente";
    btn.querySelector(".cal-status b").textContent=label;
  });
  $("calBadge").textContent=configured+"/8";
  setState("calState",broken?broken+" quebrado"+(broken>1?"s":""):configured===8?"8/8":"Faltam "+(8-configured),broken?"bad":configured===8?"ok":"warn");
  $("calMeta").textContent=broken?"Alguns elementos mudaram na página":configured===8?"Todos os pontos estão salvos":"Clique nos itens amarelos para calibrar";
}
async function page(message){return await chrome.runtime.sendMessage({type:"MV_PAGE_ACTION",message}).catch(()=>({ok:false,error:"Extensão sem resposta."}))}
async function pageAction(message,success){
  const button=message.type==="START"?$("arm"):$("stop");
  busy(button,message.type==="START"?"Armando…":"Parando…");
  const r=await page(message);
  done(button,message.type==="START"?"Armar execução DEMO":"Parar");
  if(r?.ok)show(success,"ok");else show(r?.error||"A Hezilex não respondeu.","bad");
  await refresh();
}
async function startCalibration(kind){
  const r=await page({type:"CALIBRATE",kind});
  if(!r?.ok){show(r?.error||"Abra a Hezilex antes de calibrar.","bad");return}
  show("Agora clique no elemento correspondente dentro da Hezilex.","ok");
  setTimeout(()=>window.close(),420);
}
async function copyValue(id,msg){const v=$(id).value;if(!v)return;await navigator.clipboard.writeText(v);show(msg,"ok")}
async function copyBoth(){
  const id=$("installId").value,token=$("bridgeToken").value;
  if(!id||!token)return;
  await navigator.clipboard.writeText("ID da instalação: "+id+"\nCódigo de pareamento: "+token);
  show("ID e código copiados.","ok");
}
function setState(id,text,type){const el=$(id);el.textContent=text;el.className="state "+type}
function show(text,type="ok"){const el=$("toast");el.textContent=text;el.className="toast show "+type;clearTimeout(show.t);show.t=setTimeout(()=>el.className="toast",3500)}
function busy(btn,text){btn.dataset.old=btn.textContent;btn.textContent=text;btn.disabled=true}
function done(btn,fallback){btn.textContent=btn.dataset.old||fallback;btn.disabled=false}
