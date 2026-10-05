const $=id=>document.getElementById(id);
const CAL_KEYS=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay","assetSearch"];
const OPTIONAL_CAL_KEYS=["expiryMinus","expiryPlus","stakeDisplay"];
let timer,last={};

init();
async function init(){
  bind();
  await refresh();
  timer=setInterval(refresh,10000);
}
function bind(){
  $("refreshBtn").onclick=()=>refresh(true);
  $("syncCloud").onclick=async()=>{
    busy($("syncCloud"),"Verificando…");
    const r=await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);
    done($("syncCloud"),"Sincronizar nuvem");
    if(!r?.ok){show(r?.error||"Não foi possível falar com a nuvem.","bad")}
    else if(r?.data?.claimed===false){
      show("A extensão chegou à nuvem, mas ainda NÃO está vinculada ao seu site.","bad");
      $("pairPanel").classList.add("needs-link");
      $("pairPanel").scrollIntoView({behavior:"smooth",block:"center"});
    }else show("Sincronização concluída e vínculo confirmado.","ok");
    await refresh();
  };
  $("arm").onclick=()=>pageAction({type:"START"},"Execução DEMO armada.");
  $("stop").onclick=()=>pageAction({type:"STOP"},"Execução DEMO parada.");
  $("openHezilex").onclick=async()=>{await chrome.runtime.sendMessage({type:"MV_OPEN_HEZILEX"}).catch(()=>null);window.close()};
  $("validateCal").onclick=runFunctionalTest;
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=="local")return;
    if(changes.mvCalibrationTest)renderTest(changes.mvCalibrationTest.newValue);
    if(changes.mvDemoOperationTest)renderDemoTest(changes.mvDemoOperationTest.newValue);
  });
  $("demoOpTest").onclick=runDemoOperationTest;
  $("copyId").onclick=()=>copyValue("installId","ID copiado.");
  $("copyToken").onclick=()=>copyValue("bridgeToken","Código copiado.");
  $("copyBoth").onclick=copyBoth;
  document.querySelectorAll("[data-cal]").forEach(b=>b.onclick=()=>startCalibration(b.dataset.cal));
}
async function refresh(manual=false){
  if(manual)busy($("refreshBtn"),"…");
  const [info,pageStatus,testStore]=await Promise.all([
    chrome.runtime.sendMessage({type:"GET_MV_BRIDGE_INFO"}).catch(()=>null),
    page({type:"GET_STATUS"}),
    chrome.storage.local.get(["mvCalibrationTest","mvDemoOperationTest","mvCalibrationValidation","mvSelectors"]).catch(()=>({}))
  ]);
  if(manual)done($("refreshBtn"),"↻");
  const d=info?.data||{},h=d.health||{},p=pageStatus?.diagnostics||{};
  last={d,h,p,pageStatus};
  renderTest(testStore?.mvCalibrationTest||null);
  renderDemoTest(testStore?.mvDemoOperationTest||null);

  $("installId").value=d.installId||"";
  $("bridgeToken").value=d.bridgeToken||"";

  setState("centralState",h.claimed?"Conectada":h.ok?"Vincular":"Offline",h.claimed?"ok":h.ok?"warn":"bad");
  $("centralMeta").textContent=h.claimed?"Central reconheceu esta extensão":h.ok?"Copie os códigos abaixo para o site":"Sem resposta da nuvem";

  setState("hezilexState",pageStatus?.ok?"Conectada":"Offline",pageStatus?.ok?"ok":"bad");
  const manifestVersion=chrome.runtime.getManifest().version;
  const contentVersion=pageStatus?.contentVersion||p.contentVersion||null;
  const staleContent=pageStatus?.ok&&contentVersion&&contentVersion!==manifestVersion;
  $("hezilexMeta").textContent=staleContent?("Página com script antigo "+contentVersion+" · recarregue a Hezilex"):pageStatus?.ok?(p.currentSymbol?("Ativo atual: "+p.currentSymbol):"Traderoom encontrada"):"Abra a Traderoom da Hezilex";

  const demoOk=pageStatus?.ok&&p.demoConfirmed&&p.expiry5m;
  setState("demoState",demoOk?"DEMO · 5m":p.demoConfirmed?"Ajustar 5m":"Verificar",demoOk?"ok":"warn");
  $("demoMeta").textContent=demoOk?"Conta DEMO e expiração protegidas":p.demoConfirmed?"Defina expiração em 5 minutos":"Conta DEMO ainda não confirmada";

  const mergedStates=mergeCalibrationStates({
    pageStates:p.selectorStates||{},
    storedStates:testStore?.mvCalibrationValidation?.states||{},
    test:testStore?.mvCalibrationTest||null
  });
  const localKeys=Object.keys(testStore?.mvSelectors||{});
  const mergedKeys=[...new Set([...(d.selectorKeys||[]),...localKeys])];
  renderCalibration(mergedStates,mergedKeys,pageStatus?.ok);
  renderOptionalCalibration(p.optionalSelectorStates||{},mergedKeys);

  const configured=Number(p.calibratedTotal||d.selectorCount||0);
  const states=mergedStates;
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
  $("pairBadge").textContent=paired?"CONECTADA":"AÇÃO NECESSÁRIA";
  $("pairPanel").classList.toggle("needs-link",!paired);
  $("syncCloud").textContent=paired?"Sincronizar nuvem":"Verificar conexão";
}
function mergeCalibrationStates({pageStates={},storedStates={},test=null}){
  const out={};
  const passed=new Map((test?.steps||[]).map(x=>[x.key,x]));
  const recentTest=!!test&&!test.running&&test.finishedAt&&Date.now()-Number(test.finishedAt)<30*60*1000;
  for(const key of CAL_KEYS){
    const tested=passed.get(key);
    if(recentTest&&tested){
      out[key]={status:tested.ok?"ready":"broken",configured:true,found:!!tested.ok,source:"test"};
      continue;
    }
    if(storedStates?.[key]){
      out[key]={...storedStates[key],source:"stored"};
      continue;
    }
    if(pageStates?.[key]){
      out[key]={...pageStates[key],source:"page"};
      continue;
    }
  }
  return out;
}
function renderCalibration(states,keys,pageOnline){
  let configured=0,broken=0;
  CAL_KEYS.forEach(key=>{
    const btn=document.querySelector('[data-cal="'+key+'"]');if(!btn)return;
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
  $("calMeta").textContent=broken?"Alguns elementos não estão operacionais":configured===8?"8/8 elementos operacionais":"Os amarelos ainda não foram validados";
}
function renderOptionalCalibration(states,keys){
  let configured=0;
  OPTIONAL_CAL_KEYS.forEach(key=>{
    const btn=document.querySelector('[data-cal="'+key+'"]');if(!btn)return;
    let st=states[key]?.status||((keys||[]).includes(key)?"ready":"pending");
    if(st!=="pending")configured++;
    btn.classList.remove("ready","pending","broken");btn.classList.add(st);
    const label=st==="ready"?"Calibrado":st==="broken"?"Quebrado":"Opcional";
    btn.querySelector(".cal-status b").textContent=label;
  });
  if($("advancedBadge"))$("advancedBadge").textContent=configured+"/3";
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
  show("Recalibração manual ativa. Clique UMA VEZ no elemento dentro da Hezilex; a confirmação aparecerá na própria página.","ok");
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

async function runFunctionalTest(){
  if(!last.pageStatus?.ok){show("Abra a Hezilex para testar.","bad");return}
  busy($("validateCal"),"Testando…");
  const start={running:true,startedAt:Date.now(),completed:0,total:8,steps:[]};
  renderTest(start);
  const r=await page({type:"RUN_CALIBRATION_TEST",delayMs:900});
  done($("validateCal"),"Testar calibração");
  if(r?.ok){
    show("8/8 testes passaram e a Hezilex voltou ao estado normal.","ok");
    await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);
  }else show((r?.failed??"Alguns")+" teste(s) falharam. Veja exatamente qual abaixo.","bad");
  await refresh();
}
function renderTest(t){
  const box=$("testBox");if(!box)return;
  if(!t){
    $("testSummary").textContent="Aguardando teste";
    $("testProgress").style.width="0%";
    $("testSteps").innerHTML='<div class="teststep"><span>Nenhum teste executado ainda.</span><span>—</span></div>';
    return;
  }
  const completed=Number(t.completed||0),total=Number(t.total||8),pct=Math.round(completed/total*100);
  $("testProgress").style.width=pct+"%";
  if(t.running)$("testSummary").textContent="Testando "+completed+"/"+total;
  else $("testSummary").textContent=(t.passed??0)+"/"+total+" passaram";
  const labels={demoBadge:"Conta DEMO",balance:"Saldo",expiryDisplay:"Expiração 5 min",buyButton:"Comprar",sellButton:"Vender",assetDisplay:"Ativo atual",assetButton:"Seletor de ativo",assetSearch:"Busca de ativo"};
  const doneMap=new Map((t.steps||[]).map(x=>[x.key,x]));
  const current=t.current;
  $("testSteps").innerHTML=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetDisplay","assetButton","assetSearch"].map(k=>{
    const r=doneMap.get(k),running=current===k&&!r;
    const cls=r?(r.ok?"ok":"bad"):"";
    const state=r?(r.ok?"PASSOU":"FALHOU"):running?"TESTANDO":"—";
    const title=r?.detail?(' title="'+escapeAttr(r.detail)+'"'):"";
    return '<div class="teststep '+cls+'"'+title+'><span>'+labels[k]+'</span><span>'+state+'</span></div>';
  }).join("");
}
function escapeAttr(v){return String(v??"").replace(/[&<>"]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]))}

async function runDemoOperationTest(){
  if(!last.pageStatus?.ok){show("Abra a Hezilex antes do teste operacional.","bad");return}
  if(!last.p?.demoConfirmed||!last.p?.expiry5m){show("Teste bloqueado: confirme conta DEMO e expiração de 5 min.","bad");return}
  const ok=confirm("Este teste vai enviar 1 COMPRA e 1 VENDA de verdade na CONTA DEMO atual. Nenhum dinheiro real será usado. Continuar?");
  if(!ok)return;
  busy($("demoOpTest"),"Enviando testes…");
  const r=await page({type:"RUN_DEMO_OPERATION_TEST",delayMs:1400});
  done($("demoOpTest"),"Teste operacional DEMO");
  if(r?.ok)show("COMPRA e VENDA DEMO enviadas com sucesso.","ok");
  else show(r?.error||"O teste operacional falhou.","bad");
  await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);
  await refresh();
}
function renderDemoTest(t){
  if(!$("demoTestSummary"))return;
  const span=$("demoTestSummary").querySelector("span");
  if(!t){
    span.textContent="Aguardando";
    $("demoTestResults").innerHTML='<div class="demo-result"><span>Nenhuma ordem de teste enviada.</span><span>—</span></div>';
    return;
  }
  span.textContent=t.running?("Testando "+Number(t.completed||0)+"/2"):((t.passed??0)+"/2 enviadas");
  const map=new Map((t.steps||[]).map(x=>[x.key,x]));
  const current=t.current;
  $("demoTestResults").innerHTML=["BUY","SELL"].map(k=>{
    const r=map.get(k),run=current===k&&!r,label=k==="BUY"?"COMPRA DEMO":"VENDA DEMO";
    return '<div class="demo-result '+(r?.ok?"ok":"")+'"><span>'+label+'</span><span>'+(r?.ok?"ENVIADA":run?"ENVIANDO":"—")+'</span></div>';
  }).join("");
}
