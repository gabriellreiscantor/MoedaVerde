(()=>{
if(globalThis.__MOEDAVERDE_CONTENT_V067__)return;
globalThis.__MOEDAVERDE_CONTENT_V067__=true;

const KEY="mvSelectors";
const CONTENT_VERSION="0.6.7";
const CAL_KEYS=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay","assetSearch"];
const OPTIONAL_CAL_KEYS=["expiryMinus","expiryPlus","stakeDisplay"];
const ALL_CAL_KEYS=[...CAL_KEYS,...OPTIONAL_CAL_KEYS];
let armed=false,lastAvailable={available:[],checkedAt:0},calibrationHandler=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

chrome.storage.local.get(["mvArmed"]).then(x=>{armed=!!x.mvArmed}).catch(()=>{});

chrome.runtime.onMessage.addListener((msg,_s,reply)=>{
  (async()=>{
    if(msg?.type==="CALIBRATE") return reply(await beginCalibration(msg.kind));
    if(msg?.type==="VALIDATE_CALIBRATION") return reply(await validateCalibration());
    if(msg?.type==="RUN_CALIBRATION_TEST") return reply(await runCalibrationTest(msg.delayMs||900));
    if(msg?.type==="RUN_DEMO_OPERATION_TEST") return reply(await runDemoOperationTest(msg.delayMs||1200));
    if(msg?.type==="GET_STATUS") return reply({ok:true,running:armed,contentVersion:CONTENT_VERSION,diagnostics:{...(await diagnostics()),contentVersion:CONTENT_VERSION}});
    if(msg?.type==="START"){
      const d=await diagnostics();
      if(!d.demoConfirmed) return reply({ok:false,error:"Conta DEMO não confirmada."});
      if(!d.expiry5m) return reply({ok:false,error:"Expiração de 5 minutos não confirmada."});
      if(d.calibratedTotal<8) return reply({ok:false,error:"Calibração incompleta."});
      if(Object.values(d.selectorStates||{}).some(x=>x.status==="broken")) return reply({ok:false,error:"Existe uma calibração quebrada. Rode o teste de calibração."});
      armed=true;await chrome.storage.local.set({mvArmed:true});return reply({ok:true});
    }
    if(msg?.type==="STOP"){armed=false;await chrome.storage.local.set({mvArmed:false});return reply({ok:true})}
    if(msg?.type==="SCAN_NOW") return reply({ok:true,diagnostics:await diagnostics()});
    if(msg?.type==="DISCOVER_AVAILABLE") return reply(await discoverAvailable(msg.symbols||[]));
    if(msg?.type==="DEMO_TRADE") return reply(await demoTrade(msg.payload||{}));
    reply({ok:false,error:"Mensagem desconhecida"});
  })().catch(e=>reply({ok:false,error:String(e?.message||e)}));
  return true;
});

async function selectors(){return (await chrome.storage.local.get([KEY]))[KEY]||{}}
async function settings(){return (await chrome.storage.local.get(["mvCentralSettings"])).mvCentralSettings||{}}
function q(sel){try{return sel?document.querySelector(sel):null}catch{return null}}
function text(el){return String(el?.textContent||el?.value||el?.alt||"").replace(/\s+/g," ").trim()}
function visible(el){if(!el)return false;const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>2&&r.height>2&&s.display!=="none"&&s.visibility!=="hidden"&&Number(s.opacity||1)>0}
function parseMoney(v){const m=String(v||"").replace(/[^0-9,.-]/g,"").replace(/\.(?=\d{3}(?:\D|$))/g,"").replace(",",".");const n=Number(m);return Number.isFinite(n)?n:null}
function compact(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]/gi,"").toUpperCase()}
function demoFrom(el){return /demo|treino|practice|virtual/i.test(text(el))}
function expiry5(el){const t=text(el).toLowerCase();return /(^|\D)5\s*(min|m)\b/.test(t)||/00:?05:?00/.test(t)}
function all(selector){try{return [...document.querySelectorAll(selector)]}catch{return[]}}
async function setCalibrationHealth(key,status,detail="",source="live"){
  const st=await chrome.storage.local.get(["mvCalibrationHealth"]);
  const map={...(st.mvCalibrationHealth||{})};
  map[key]={status,detail,source,at:Date.now()};
  await chrome.storage.local.set({mvCalibrationHealth:map});
  return map[key];
}
async function getCalibrationHealth(){return (await chrome.storage.local.get(["mvCalibrationHealth"])).mvCalibrationHealth||{}}
function telemetry(event_type,step,ok,message,details={}){
  chrome.runtime.sendMessage({type:"MV_TELEMETRY",event:{event_type,step,ok,message,details:{...details,content_version:CONTENT_VERSION,url:location.href}}}).catch(()=>{});
}
function showPageToast(message,ok=true){
  document.getElementById("mv-calibration-toast")?.remove();
  const el=document.createElement("div");
  el.id="mv-calibration-toast";
  el.textContent=message;
  Object.assign(el.style,{position:"fixed",right:"22px",bottom:"22px",zIndex:"2147483647",padding:"12px 16px",borderRadius:"12px",font:"700 13px system-ui",color:ok?"#041109":"#fff",background:ok?"#58ef91":"#d94757",boxShadow:"0 12px 35px rgba(0,0,0,.35)",pointerEvents:"none"});
  document.documentElement.appendChild(el);
  setTimeout(()=>el.remove(),2400);
}
function selectorForKind(kind,target){
  if(kind==="assetDisplay"){
    const item=target.closest(".item,[class*='item']");
    const title=item?.querySelector(".title,[class*='title']");
    if(item?.classList.contains("active")&&title){
      const semantic="section.theme-default > section:nth-of-type(1) .item.active .title";
      try{if([...document.querySelectorAll(semantic)].includes(title))return semantic}catch{}
      const simple=".item.active .title";
      try{if([...document.querySelectorAll(simple)].includes(title))return simple}catch{}
    }
  }
  return cssSelector(target);
}

async function beginCalibration(kind){
  if(!ALL_CAL_KEYS.includes(kind))return {ok:false,error:"Item de calibração inválido."};
  telemetry("calibration_start",kind,true,"Aguardando clique do usuário",{});
  showPageToast("MoedaVerde: clique no elemento de "+kind,true);
  if(calibrationHandler)document.removeEventListener("click",calibrationHandler,true);
  calibrationHandler=async e=>{
    e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
    document.removeEventListener("click",calibrationHandler,true);calibrationHandler=null;
    try{
      const raw=e.target;
      const target=normalizeCalibrationTarget(kind,raw);
      const sel=selectorForKind(kind,target);
      telemetry("calibration_click",kind,null,"Elemento clicado",{
        raw_tag:raw?.tagName||null,
        raw_text:text(raw).slice(0,120),
        target_tag:target?.tagName||null,
        target_text:text(target).slice(0,120),
        selector:sel
      });

      const stored=await selectors();
      stored[kind]=sel;
      const prev=(await chrome.storage.local.get(["mvCalibrationValidation"])).mvCalibrationValidation||{at:0,states:{}};
      const dirtyStore=await chrome.storage.local.get(["mvCalibrationDirtyKeys"]);
      const dirtyKeys=[...new Set([...(dirtyStore.mvCalibrationDirtyKeys||[]),kind])];
      await chrome.storage.local.set({
        [KEY]:stored,
        mvCalibrationValidation:{at:Date.now(),states:{...(prev.states||{}),[kind]:{status:"ready",configured:true,found:true,manual:true}}},
        mvCalibrationDirty:true,
        mvCalibrationDirtyKeys:dirtyKeys,
        mvCalibrationReadyForUpload:false
      });

      const verifyStore=(await chrome.storage.local.get([KEY]))[KEY]||{};
      const saved=verifyStore[kind]===sel;
      const found=!!q(sel);
      const valid=found&&validFor(kind,q(sel),[]);
      const ok=saved&&found&&valid;

      telemetry("calibration_saved",kind,ok,ok?"Calibração salva e validada":"Calibração foi salva, mas não validou",{
        selector:sel,saved,found,valid,value:text(q(sel)).slice(0,120)
      });

      if(ok){
        await setCalibrationHealth(kind,"ready","Calibração manual validada","manual");
        showPageToast("✓ "+calibrationLabel(kind)+" operacional",true);
      }else{
        const current=(await chrome.storage.local.get(["mvCalibrationValidation"])).mvCalibrationValidation||{at:Date.now(),states:{}};
        current.states={...(current.states||{}),[kind]:{status:"broken",configured:true,found}};
        current.at=Date.now();
        await chrome.storage.local.set({mvCalibrationValidation:current});
        await setCalibrationHealth(kind,"broken","Calibração manual não validou","manual");
        showPageToast("✕ Não consegui validar "+calibrationLabel(kind),false);
      }
    }catch(err){
      await setCalibrationHealth(kind,"broken",String(err?.message||err),"manual").catch(()=>{});
      telemetry("calibration_error",kind,false,String(err?.message||err),{});
      showPageToast("✕ Erro ao calibrar: "+String(err?.message||err),false);
    }
  };
  document.addEventListener("click",calibrationHandler,true);
  return {ok:true,waiting:true,kind,contentVersion:CONTENT_VERSION};
}
function calibrationLabel(kind){
  return ({demoBadge:"Conta DEMO",balance:"Saldo",expiryDisplay:"Expiração",buyButton:"Comprar",sellButton:"Vender",assetButton:"Seletor de ativo",assetDisplay:"Ativo atual",assetSearch:"Busca de ativo",expiryMinus:"Expiração −",expiryPlus:"Expiração +",stakeDisplay:"Valor da operação"})[kind]||kind;
}

function normalizeCalibrationTarget(kind,target){
  if(!(target instanceof Element))throw new Error("Elemento inválido");
  if(["buyButton","sellButton","assetButton","expiryMinus","expiryPlus"].includes(kind))return target.closest("button")||target;
  if(kind==="assetSearch")return target.closest("input")||target;
  if(kind==="stakeDisplay"){
    const input=target.closest("input");if(input)return input;
    let n=target;for(let i=0;i<4&&n;i++,n=n.parentElement){if(visible(n)&&parseMoney(text(n))!==null&&text(n).length<60)return n}
    return target;
  }
  if(kind==="assetDisplay"){
    const item=target.closest(".item,[class*='item']");
    const title=item?.querySelector(".title,[class*='title']");
    if(title&&visible(title)&&!title.closest(".top-megamenu,.megamenu-symbols"))return title;
    const direct=target.closest(".title,[class*='title']");
    if(direct&&visible(direct)&&!direct.closest(".top-megamenu,.megamenu-symbols"))return direct;
    let n=target;
    for(let i=0;i<4&&n;i++,n=n.parentElement){
      const t=text(n);
      if(visible(n)&&!n.closest(".top-megamenu,.megamenu-symbols")&&t&&t.length<=80)return n;
    }
  }
  return target;
}

function cssSelector(el){
  if(!(el instanceof Element))throw new Error("Elemento inválido");
  if(el.id&&el.id!=="top")return "#"+CSS.escape(el.id);
  const testAttrs=["data-testid","aria-label","name","placeholder"];
  for(const a of testAttrs){const v=el.getAttribute(a);if(v&&v.length<90){const s=el.tagName.toLowerCase()+"["+a+'="'+CSS.escape(v)+'"]';try{if(document.querySelectorAll(s).length===1)return s}catch{}}}
  const parts=[];let n=el;
  while(n&&n!==document.body&&parts.length<6){
    let p=n.tagName.toLowerCase();
    const cls=[...n.classList].filter(x=>x&&!/active|selected|hover|focus|open|show/i.test(x)).slice(0,3);
    if(cls.length)p+="."+cls.map(CSS.escape).join(".");
    const siblings=n.parentElement?[...n.parentElement.children].filter(x=>x.tagName===n.tagName):[];
    if(siblings.length>1)p+=`:nth-of-type(${siblings.indexOf(n)+1})`;
    parts.unshift(p);n=n.parentElement;
  }
  return parts.join(" > ");
}

function validFor(kind,el,symbols=[]){
  if(!el)return false;
  if(kind==="assetSearch")return el instanceof HTMLInputElement&&visible(el);
  if(kind==="expiryMinus"||kind==="expiryPlus")return !!(el.closest("button")||el.tagName==="BUTTON")&&visible(el);
  if(kind==="stakeDisplay")return visible(el)&&parseMoney(text(el))!==null;
  if(kind==="buyButton"||kind==="sellButton"){
    const btn=el.closest("button")||(el.tagName==="BUTTON"?el:null);
    return !!btn&&visible(btn)&&!btn.disabled;
  }
  if(kind==="demoBadge")return visible(el)&&demoFrom(el);
  if(kind==="expiryDisplay")return visible(el)&&expiry5(el);
  if(kind==="balance")return visible(el)&&parseMoney(text(el))!==null;
  if(kind==="assetDisplay"){
    const t=text(el).trim();
    return visible(el)&&!el.closest(".top-megamenu,.megamenu-symbols")&&t.length>0&&t.length<=80;
  }
  return visible(el);
}

async function findElement(kind,s){
  const cfg=await settings(),symbols=(cfg.symbols||[]).map(String);
  const exact=q(s[kind]);
  if(validFor(kind,exact,symbols))return exact;

  let found=null;
  if(kind==="buyButton"){
    found=all("button").find(el=>visible(el)&&(/comprar|buy/i.test(text(el))||el.classList.contains("green")));
  }else if(kind==="sellButton"){
    found=all("button").find(el=>visible(el)&&(/vender|sell/i.test(text(el))||el.classList.contains("red")));
  }else if(kind==="demoBadge"){
    found=all("div,span,b,strong").filter(visible).find(el=>/conta\s*demo|demo/i.test(text(el))&&text(el).length<80);
  }else if(kind==="expiryDisplay"){
    found=all("div,span,b,strong").filter(visible).find(el=>expiry5(el)&&text(el).length<40);
  }else if(kind==="balance"){
    found=q(".account-resume .text-orange .countup-wrap span")||all("span,b,strong").filter(visible).find(el=>/R\$/.test(text(el))&&parseMoney(text(el))!==null);
  }else if(kind==="assetSearch"){
    found=q('input[placeholder*="Pesquisar"]')||q('input[placeholder*="ativo"]')||q(".top-megamenu input.form-control")||q(".megamenu-symbols input");
    if(found&&!visible(found))found=null;
    if(!found)found=all("input").filter(visible).find(el=>/pesquisar.*ativo|buscar.*ativo|search.*asset/i.test((el.placeholder||"")+" "+(el.getAttribute("aria-label")||"")));
  }else if(kind==="assetDisplay"){
    found=q(".item.active .title")||q(".item.active [class*='title']");
    if(!found){
      const candidates=all(".title,[class*='title']").filter(el=>visible(el)&&!el.closest(".top-megamenu,.megamenu-symbols")&&text(el).length>0&&text(el).length<=80);
      found=candidates.find(el=>symbols.some(sym=>compact(text(el))===compact(sym)))||candidates.find(el=>/bitcoin|ethereum|euro|d[oó]lar|pound|yen|gold|silver/i.test(text(el)))||null;
    }
  }else if(kind==="assetButton"){
    found=q("#tour_add_symbol")||q(".icon-button.p-0 button")||all("button").filter(visible).find(el=>el.querySelector(".material-symbols-outlined")&&/symbol|asset|expand|search|keyboard_arrow|add/i.test(text(el)+text(el.querySelector(".material-symbols-outlined"))));
  }

  if(found){
    if(["buyButton","sellButton","assetButton","expiryMinus","expiryPlus"].includes(kind))found=found.closest("button")||found;
    const repaired=cssSelector(found);
    if(repaired&&repaired!==s[kind]){
      s[kind]=repaired;
      await chrome.storage.local.set({[KEY]:s,mvCalibrationDirty:true,mvCalibrationReadyForUpload:false});
    }
  }
  return found;
}

async function quickSelectorStates(){
  const s=await selectors(),health=await getCalibrationHealth(),states={};
  for(const k of CAL_KEYS){
    if(k==="assetSearch"){
      const visibleSearch=await findElement("assetSearch",s);
      if(visibleSearch){
        states[k]={status:"ready",configured:true,found:true,source:"live"};
        await setCalibrationHealth(k,"ready","Busca visível","live");
      }else if(health[k]?.status){
        states[k]={status:health[k].status,configured:!!s[k]||health[k].status==="ready",found:health[k].status==="ready",source:health[k].source||"health"};
      }else{
        states[k]={status:"pending",configured:!!s[k],found:false,source:"none"};
      }
      continue;
    }
    const el=await findElement(k,s),found=!!el;
    if(found){
      states[k]={status:"ready",configured:true,found:true,source:s[k]?"saved_or_auto":"auto"};
      await setCalibrationHealth(k,"ready","Elemento localizado","live");
    }else if(s[k]||health[k]?.status==="ready"){
      states[k]={status:"broken",configured:!!s[k],found:false,source:"live"};
      await setCalibrationHealth(k,"broken","Elemento não localizado","live");
    }else{
      states[k]={status:"pending",configured:false,found:false,source:"none"};
    }
  }
  return states;
}

async function validateCalibration(){
  const states=await quickSelectorStates();
  const result={at:Date.now(),states};
  await chrome.storage.local.set({mvCalibrationValidation:result});
  return {ok:Object.values(states).every(x=>x.status==="ready"),...result};
}

async function writeTest(test){await chrome.storage.local.set({mvCalibrationTest:test})}
async function writeDemoTest(test){await chrome.storage.local.set({mvDemoOperationTest:test})}
function flash(el,kind="ok"){
  if(!el)return;const target=el.closest("button")||el;
  const oldOutline=target.style.outline,oldOffset=target.style.outlineOffset,oldTransition=target.style.transition;
  target.style.transition="outline-color .18s ease";target.style.outline=kind==="ok"?"3px solid #58ef91":"3px solid #ff7282";target.style.outlineOffset="3px";
  setTimeout(()=>{target.style.outline=oldOutline;target.style.outlineOffset=oldOffset;target.style.transition=oldTransition},700);
}
function probeClick(el){
  const target=el?.closest("button")||el;if(!target||!visible(target))return false;
  let caught=false;
  const stop=e=>{caught=true;e.preventDefault();e.stopPropagation();e.stopImmediatePropagation()};
  document.addEventListener("click",stop,true);
  try{target.click()}finally{document.removeEventListener("click",stop,true)}
  return caught;
}
async function closeAssetMenu(s){
  let search=await findElement("assetSearch",s);
  if(!search)return true;
  search.blur?.();
  for(const target of [search,document,window]){try{target.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true}))}catch{}}
  await sleep(180);
  search=await findElement("assetSearch",s);if(!search)return true;
  const btn=await findElement("assetButton",s);if(btn){(btn.closest("button")||btn).click();await sleep(250)}
  return !(await findElement("assetSearch",s));
}

async function runCalibrationTest(delayMs=900){
  const delay=Math.max(500,Math.min(2200,Number(delayMs)||900));
  const s=await selectors(),cfg=await settings(),symbols=(cfg.symbols||[]).map(String),results=[];
  const test={running:true,startedAt:Date.now(),completed:0,total:8,current:null,steps:results};
  await closeAssetMenu(s).catch(()=>{});
  await writeTest(test);

  const record=async(key,label,fn)=>{
    test.current=key;await writeTest({...test,steps:[...results]});
    let ok=false,detail="";
    try{const r=await fn();ok=!!r.ok;detail=String(r.detail||"")}catch(e){detail=String(e?.message||e)}
    results.push({key,label,ok,detail,at:Date.now()});test.completed=results.length;
    await setCalibrationHealth(key,ok?"ready":"broken",detail,"functional_test");
    await writeTest({...test,steps:[...results]});await sleep(delay);
  };

  await record("demoBadge","Conta DEMO",async()=>{const el=await findElement("demoBadge",s),ok=!!el&&demoFrom(el);flash(el,ok?"ok":"bad");return{ok,detail:ok?"Conta DEMO reconhecida":"Conta DEMO não encontrada"}});
  await record("balance","Saldo",async()=>{const el=await findElement("balance",s),value=parseMoney(text(el)),ok=!!el&&value!==null;flash(el,ok?"ok":"bad");return{ok,detail:ok?("Saldo lido: "+value.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})):"Saldo não encontrado"}});
  await record("expiryDisplay","Expiração 5 min",async()=>{const el=await findElement("expiryDisplay",s),ok=!!el&&expiry5(el);flash(el,ok?"ok":"bad");return{ok,detail:ok?"5 minutos confirmado":"Expiração 5 min não encontrada"}});
  await record("buyButton","Comprar",async()=>{const el=await findElement("buyButton",s),ok=!!el&&probeClick(el);flash(el,ok?"ok":"bad");return{ok,detail:ok?"Clique testado e interceptado — nenhuma ordem enviada":"Botão Comprar não respondeu ao teste"}});
  await record("sellButton","Vender",async()=>{const el=await findElement("sellButton",s),ok=!!el&&probeClick(el);flash(el,ok?"ok":"bad");return{ok,detail:ok?"Clique testado e interceptado — nenhuma ordem enviada":"Botão Vender não respondeu ao teste"}});
  await record("assetDisplay","Ativo atual",async()=>{const el=await findElement("assetDisplay",s),value=text(el),ok=!!el&&!!value;flash(el,ok?"ok":"bad");return{ok,detail:ok?("Ativo atual: "+value):"Não consegui identificar o ativo atual"}});
  await record("assetButton","Seletor de ativo",async()=>{
    try{
      const input=await openAssetMenu(s);
      const btn=await findElement("assetButton",s);
      flash(btn||input,"ok");
      return{ok:!!input,detail:"Seletor abriu e a busca apareceu"};
    }catch(e){return{ok:false,detail:String(e?.message||e)}}
  });
  await record("assetSearch","Buscar ativo",async()=>{
    const input=await findElement("assetSearch",s);if(!input)return{ok:false,detail:"Campo de busca não encontrado"};
    flash(input,"ok");input.focus();
    const current=text(await findElement("assetDisplay",s));
    const probe=symbols.find(x=>compact(x)!==compact(current))||symbols[0]||"EUR/USD";
    setInput(input,probe);await sleep(400);
    const option=findVisibleSymbol(probe,input),ok=!!option;
    if(option)flash(option,"ok");
    setInput(input,"");await closeAssetMenu(s);
    return{ok,detail:ok?("Busca encontrou "+probe+" e o menu foi fechado"):(probe+" não apareceu na busca")};
  });

  await closeAssetMenu(s).catch(()=>{});
  const states={};for(const r of results)states[r.key]={status:r.ok?"ready":"broken",configured:!!s[r.key],found:r.ok};
  const passed=results.filter(x=>x.ok).length,validation={at:Date.now(),states};
  const dirtyStore=await chrome.storage.local.get(["mvCalibrationDirty","mvCalibrationDirtyKeys"]);
  const dirty=dirtyStore.mvCalibrationDirty===true||(dirtyStore.mvCalibrationDirtyKeys||[]).length>0;
  await chrome.storage.local.set({
    mvCalibrationValidation:validation,
    ...(passed===8&&dirty?{mvCalibrationReadyForUpload:true,mvCalibrationDirty:false,mvCalibrationDirtyKeys:[]}:{})
  });
  const final={running:false,startedAt:test.startedAt,finishedAt:Date.now(),completed:8,total:8,current:null,passed,failed:8-passed,steps:results};
  await writeTest(final);
  telemetry("calibration_test","all",passed===8,passed+"/8 etapas passaram",{passed,failed:8-passed,steps:results.map(x=>({key:x.key,ok:x.ok,detail:x.detail}))});
  return{ok:passed===8,...final};
}

async function runDemoOperationTest(delayMs=1200){
  const delay=Math.max(900,Math.min(2500,Number(delayMs)||1200)),s=await selectors();
  const d=await diagnostics();
  if(!d.demoConfirmed)throw new Error("Bloqueado: a conta DEMO não foi confirmada.");
  if(!d.expiry5m)throw new Error("Bloqueado: a expiração não está em 5 minutos.");
  const buy=await findElement("buyButton",s),sell=await findElement("sellButton",s);
  if(!buy||!sell)throw new Error("Comprar/Vender não encontrados.");
  const test={running:true,startedAt:Date.now(),completed:0,total:2,current:"BUY",steps:[]};await writeDemoTest(test);
  (buy.closest("button")||buy).click();flash(buy,"ok");test.steps.push({key:"BUY",ok:true,detail:"Ordem DEMO de compra enviada",at:Date.now()});test.completed=1;test.current="SELL";await writeDemoTest({...test,steps:[...test.steps]});
  await sleep(delay);
  const d2=await diagnostics();if(!d2.demoConfirmed||!d2.expiry5m)throw new Error("Proteção DEMO/5m falhou antes do segundo teste.");
  (sell.closest("button")||sell).click();flash(sell,"ok");test.steps.push({key:"SELL",ok:true,detail:"Ordem DEMO de venda enviada",at:Date.now()});test.completed=2;
  const final={...test,running:false,current:null,finishedAt:Date.now(),passed:2,failed:0,steps:[...test.steps]};await writeDemoTest(final);
  return{ok:true,...final,balanceBefore:d.balance};
}

async function diagnostics(){
  const s=await selectors();
  const demo=await findElement("demoBadge",s),bal=await findElement("balance",s),exp=await findElement("expiryDisplay",s),asset=await findElement("assetDisplay",s);
  const selectorStates=await quickSelectorStates();
  const optionalSelectorStates={};
  for(const k of OPTIONAL_CAL_KEYS){
    if(!s[k])optionalSelectorStates[k]={status:"pending",configured:false,found:false};
    else{
      const el=q(s[k]);
      const ok=validFor(k,el,[]);
      optionalSelectorStates[k]={status:ok?"ready":"broken",configured:true,found:ok};
    }
  }
  const stakeEl=s.stakeDisplay?q(s.stakeDisplay):null;
  return{
    demoConfirmed:!!demo&&demoFrom(demo),
    expiry5m:!!exp&&expiry5(exp),
    balance:parseMoney(text(bal)),
    currentSymbol:text(asset)||null,
    stakeValue:stakeEl?parseMoney(text(stakeEl)):null,
    calibratedTotal:Object.values(selectorStates).filter(x=>x.status==="ready").length,
    operationalTotal:Object.values(selectorStates).filter(x=>x.status==="ready").length,
    selectorStates,
    optionalSelectorStates,
    availableSymbols:lastAvailable.available,
    platformAvailability:lastAvailable
  };
}

async function openAssetMenu(s){
  let input=await findElement("assetSearch",s);if(input)return input;
  const button=await findElement("assetButton",s);if(!button)throw new Error("Seletor de ativo não encontrado.");
  const target=button.closest("button")||button;
  target.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true,view:window}));
  target.dispatchEvent(new MouseEvent("mouseup",{bubbles:true,cancelable:true,view:window}));
  target.click();
  for(let i=0;i<12;i++){
    await sleep(120);
    input=await findElement("assetSearch",s);
    if(input)return input;
  }
  throw new Error("Seletor foi clicado, mas a busca de ativo não abriu.");
}
async function discoverAvailable(symbols){
  const s=await selectors(),input=await openAssetMenu(s),available=[];
  for(const symbol of symbols.slice(0,20)){setInput(input,symbol);await sleep(180);if(findVisibleSymbol(symbol,input))available.push(symbol)}
  setInput(input,"");await closeAssetMenu(s);
  lastAvailable={available,checkedAt:Date.now(),configured:symbols.length};return {ok:true,...lastAvailable};
}
function findVisibleSymbol(symbol,input){
  const want=compact(symbol),root=input?.closest('[role="dialog"],.modal,.dropdown,.popover,.top-megamenu,.megamenu-symbols')||document.body;
  const nodes=[...root.querySelectorAll("button,[role=option],[role=button],li,tr,a,div,span")];
  return nodes.filter(visible).sort((a,b)=>a.children.length-b.children.length).find(el=>compact(text(el))===want||compact(text(el)).includes(want))||null;
}
function setInput(input,value){
  const desc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");desc?.set?.call(input,value);
  input.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:value}));
  input.dispatchEvent(new Event("change",{bubbles:true}));
}
async function switchAsset(symbol){
  const s=await selectors(),current=await findElement("assetDisplay",s);if(compact(text(current))===compact(symbol))return true;
  const input=await openAssetMenu(s);setInput(input,symbol);await sleep(260);
  const option=findVisibleSymbol(symbol,input);if(!option){await closeAssetMenu(s);throw new Error(`Não encontrei ${symbol} na lista disponível da Hezilex.`)}
  (option.closest("button,[role=option],[role=button],li,a")||option).click();await sleep(500);
  const after=await findElement("assetDisplay",s);const ok=compact(text(after))===compact(symbol)||compact(text(after)).includes(compact(symbol));
  if(!ok)await closeAssetMenu(s);return ok;
}
async function demoTrade(p){
  if(!armed)throw new Error("Execução DEMO não está armada.");
  const s=await selectors(),d=await diagnostics();
  if(!d.demoConfirmed)throw new Error("Execução bloqueada: conta DEMO não confirmada.");
  if(!d.expiry5m)throw new Error("Execução bloqueada: expiração de 5 min não confirmada.");
  const direction=String(p.direction).toUpperCase();if(!["BUY","SELL"].includes(direction))throw new Error("Direção inválida.");
  if(!p.symbol)throw new Error("Ativo ausente.");
  const ok=await switchAsset(String(p.symbol));if(!ok)throw new Error("Não consegui confirmar a troca do ativo.");
  const d2=await diagnostics();if(!d2.demoConfirmed||!d2.expiry5m)throw new Error("Proteção DEMO/5m falhou após troca de ativo.");
  const target=await findElement(direction==="BUY"?"buyButton":"sellButton",s);if(!target||!visible(target))throw new Error("Botão de compra/venda não encontrado.");
  (target.closest("button")||target).click();
  await chrome.storage.local.set({mvLastDemoAction:{symbol:p.symbol,direction:p.direction,at:Date.now(),referencePrice:p.reference_price||null,confidence:p.confidence||null}});
  return {ok:true,symbol:p.symbol,direction:p.direction,balanceBefore:d2.balance};
}
})();