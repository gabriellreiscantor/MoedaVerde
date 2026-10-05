const $=id=>document.getElementById(id);
const CAL_LABELS={
  demoBadge:"Conta DEMO",balance:"Saldo",expiryDisplay:"Expiração 5 min",buyButton:"Comprar",
  sellButton:"Vender",assetButton:"Seletor de ativo",assetDisplay:"Ativo atual",assetSearch:"Busca de ativo"
};
let timer;

init();

async function init(){
  bind();
  await syncAndRefresh(true);
  timer=setInterval(()=>refresh(false),12000);
}

function bind(){
  $("refresh").onclick=()=>syncAndRefresh(true);
  $("sync").onclick=()=>syncAndRefresh(true);
  $("arm").onclick=armDemo;
  $("stop").onclick=stopDemo;
  $("copyId").onclick=()=>copy("installId","ID copiado.");
  $("copyToken").onclick=()=>copy("bridgeToken","Código copiado.");
  document.querySelectorAll("[data-cal]").forEach(b=>b.onclick=()=>startCalibration(b.dataset.cal));
}

async function syncAndRefresh(manual=false){
  setNotice(manual?"Sincronizando...":"", "");
  await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);
  await refresh(true);
}

async function refresh(verify=true){
  const info=await chrome.runtime.sendMessage({type:"GET_MV_BRIDGE_INFO"}).catch(()=>null);
  const page=await sendPage({type:"GET_STATUS"});
  const validation=verify&&page?.ok?await sendPage({type:"VERIFY_CALIBRATION"}):null;
  const d=info?.data||{},h=d.health||{},p=page?.diagnostics||{};
  const linked=!!h.claimed;
  const pageOk=!!page?.ok;
  const demoOk=!!p.demoConfirmed;
  const expiryOk=!!p.expiry5m;

  $("installId").value=d.installId||"";
  $("bridgeToken").value=d.bridgeToken||"";

  setStatus("central",linked?"Vinculada":h.ok?"Aguardando vínculo":"Offline",linked?"ok":h.ok?"warn":"bad",
    linked?"Conectada à sua central":"Abra Conexão no site e vincule");
  setStatus("page",pageOk?"Conectada":"Não encontrada",pageOk?"ok":"bad",
    pageOk?(p.currentSymbol||"Traderoom aberta"):"Abra app.hezilex.com/traderoom");
  setStatus("demo",demoOk?"DEMO confirmada":"Não confirmada",demoOk?"ok":"warn",
    expiryOk?"Expiração 5 min confirmada":"Confira conta DEMO e expiração");
    
  const states=validation?.calibration?.states||{};
  paintCalibration(states,d.selectorCount||p.calibratedTotal||0);
  const okCount=validation?.calibration?.ok ?? Object.values(states).filter(x=>x==="ok").length;
  const total=validation?.calibration?.total||8;
  const rev=d.cloudCalibration?.revision||h.calibrationRevision;
  $("calState").textContent=okCount+"/"+total;
  $("calState").className=okCount===8?"ok":okCount>0?"warn":"bad";
  $("calMeta").textContent=rev?("Salva na nuvem · revisão "+rev):(d.selectorCount?"Salva localmente · aguardando nuvem":"Ainda não calibrada");

  $("pairForm").style.display=linked?"none":"block";
  $("linkedBox").classList.toggle("show",linked);

  const armed=!!page?.running;
  $("runPill").textContent=armed?"ARMADA":linked&&pageOk?"PRONTA":"ATENÇÃO";
  $("runPill").className="state-pill "+(armed?"ok":linked&&pageOk?"warn":"bad");
  $("arm").textContent=armed?"Conta DEMO armada ✓":"Armar conta DEMO";
  $("arm").disabled=armed||!pageOk||!demoOk||!expiryOk;
  $("stop").disabled=!armed;

  if(armed){
    $("headline").textContent="Conta DEMO armada";
    $("headlineMeta").textContent="A central pode preparar execuções DEMO quando os critérios forem atendidos.";
  }else if(!linked){
    $("headline").textContent="Falta vincular à central";
    $("headlineMeta").textContent="Copie os dois códigos abaixo e cole em Conexão no site.";
  }else if(!pageOk){
    $("headline").textContent="Abra a Hezilex";
    $("headlineMeta").textContent="A extensão está vinculada, mas não encontrou a Traderoom.";
  }else if(okCount<8){
    $("headline").textContent="Calibração incompleta";
    $("headlineMeta").textContent="Corrija os itens amarelos ou vermelhos antes de armar.";
  }else{
    $("headline").textContent="Tudo pronto";
    $("headlineMeta").textContent="Central vinculada, Hezilex conectada e calibração validada.";
  }
  if(h.lastError)setNotice("Última sincronização: "+h.lastError,"bad");
  else if(verify)setNotice("Status atualizado.","ok",1200);
}

function setStatus(id,text,cls,meta){
  $(id).textContent=text;$(id).className=cls;
  $(id+"Meta").textContent=meta||"";
}

function paintCalibration(states,savedCount){
  document.querySelectorAll("[data-cal]").forEach(btn=>{
    const key=btn.dataset.cal;
    let state=states[key];
    if(!state)state=savedCount?"broken":"missing";
    btn.classList.remove("ok","missing","broken");
    btn.classList.add(state);
    const small=btn.querySelector("small");
    if(state==="ok")small.textContent="Calibrado";
    else if(state==="broken")small.textContent="Recalibrar";
    else small.textContent="Não calibrado";
    btn.title=state==="ok"?"Marcação funcionando. Clique para recalibrar.":state==="broken"?"A marcação salva não foi encontrada. Clique para recalibrar.":"Clique e depois selecione o elemento na Hezilex.";
  });
}

async function armDemo(){
  setNotice("Armando conta DEMO...","");
  const res=await sendPage({type:"START"});
  if(!res?.ok){setNotice("Não consegui armar. Abra a Traderoom da Hezilex e tente novamente.","bad");return}
  setNotice("Conta DEMO armada.","ok");
  await refresh(false);
}

async function stopDemo(){
  const res=await sendPage({type:"STOP"});
  if(!res?.ok){setNotice("Não consegui falar com a Hezilex.","bad");return}
  setNotice("Execução DEMO parada.","ok");
  await refresh(false);
}

async function sendPage(msg){
  const tabs=await chrome.tabs.query({url:["*://hezilex.com/*","*://*.hezilex.com/*"]});
  const t=tabs.find(x=>x.active)||tabs[0];
  if(!t?.id)return null;
  try{return await chrome.tabs.sendMessage(t.id,msg)}catch{return null}
}

async function copy(id,message){
  const v=$(id).value;if(!v)return;
  await navigator.clipboard.writeText(v);
  setNotice(message,"ok",1200);
}

async function startCalibration(kind){
  const tabs=await chrome.tabs.query({url:["*://hezilex.com/*","*://*.hezilex.com/*"]});
  const t=tabs.find(x=>x.active)||tabs[0];
  if(!t?.id){setNotice("Abra a Traderoom da Hezilex antes de calibrar.","bad");return}
  await chrome.tabs.update(t.id,{active:true}).catch(()=>{});
  chrome.tabs.sendMessage(t.id,{type:"CALIBRATE",kind}).catch(()=>{});
  setNotice("Agora clique em “"+(CAL_LABELS[kind]||kind)+"” dentro da Hezilex.","ok");
  setTimeout(()=>window.close(),420);
}

function setNotice(text,type="",ttl=0){
  const n=$("notice");
  if(!text){n.className="notice";n.textContent="";return}
  n.textContent=text;n.className="notice show "+type;
  if(ttl)setTimeout(()=>{if(n.textContent===text){n.className="notice";n.textContent=""}},ttl);
}
