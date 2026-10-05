(()=>{
if(globalThis.__MOEDAVERDE_CONTENT_V061__)return;
globalThis.__MOEDAVERDE_CONTENT_V061__=true;

const KEY="mvSelectors";
const CAL_KEYS=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay","assetSearch"];
const PERSISTENT_KEYS=new Set(["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay"]);
let armed=false,lastAvailable={available:[],checkedAt:0},calibrationHandler=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

chrome.storage.local.get(["mvArmed"]).then(x=>{armed=!!x.mvArmed}).catch(()=>{});

chrome.runtime.onMessage.addListener((msg,_s,reply)=>{
  (async()=>{
    if(msg?.type==="CALIBRATE") return reply(await beginCalibration(msg.kind));
    if(msg?.type==="VALIDATE_CALIBRATION") return reply(await validateCalibration());
    if(msg?.type==="RUN_CALIBRATION_TEST") return reply(await runCalibrationTest(msg.delayMs||900));
    if(msg?.type==="GET_STATUS") return reply({ok:true,running:armed,diagnostics:await diagnostics()});
    if(msg?.type==="START"){
      const d=await diagnostics();
      if(!d.demoConfirmed) return reply({ok:false,error:"Conta DEMO não confirmada."});
      if(!d.expiry5m) return reply({ok:false,error:"Expiração de 5 minutos não confirmada."});
      if(d.calibratedTotal<8) return reply({ok:false,error:"Calibração incompleta."});
      if(Object.values(d.selectorStates||{}).some(x=>x.status==="broken")) return reply({ok:false,error:"Existe uma calibração quebrada. Valide ou recalibre."});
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

async function beginCalibration(kind){
  if(!CAL_KEYS.includes(kind))return {ok:false,error:"Item de calibração inválido."};
  if(calibrationHandler)document.removeEventListener("click",calibrationHandler,true);
  calibrationHandler=async e=>{
    e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
    document.removeEventListener("click",calibrationHandler,true);
    calibrationHandler=null;
    const sel=cssSelector(e.target),all=await selectors();
    all[kind]=sel;
    await chrome.storage.local.set({[KEY]:all,mvCalibrationValidation:null});
  };
  document.addEventListener("click",calibrationHandler,true);
  return {ok:true,waiting:true,kind};
}

function cssSelector(el){
  if(!(el instanceof Element))throw new Error("Elemento inválido");
  if(el.id)return "#"+CSS.escape(el.id);
  const parts=[];let n=el;
  while(n&&n!==document.body&&parts.length<5){
    let p=n.tagName.toLowerCase();
    const cls=[...n.classList].filter(x=>x&&!/active|selected|hover|focus/i.test(x)).slice(0,2);
    if(cls.length)p+="."+cls.map(CSS.escape).join(".");
    const siblings=n.parentElement?[...n.parentElement.children].filter(x=>x.tagName===n.tagName):[];
    if(siblings.length>1)p+=`:nth-of-type(${siblings.indexOf(n)+1})`;
    parts.unshift(p);n=n.parentElement;
  }
  return parts.join(" > ");
}
function q(sel){try{return sel?document.querySelector(sel):null}catch{return null}}
function text(el){return String(el?.textContent||el?.value||"").replace(/\s+/g," ").trim()}
function visible(el){if(!el)return false;const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>2&&r.height>2&&s.display!=="none"&&s.visibility!=="hidden"}
function parseMoney(v){const m=String(v||"").replace(/[^0-9,.-]/g,"").replace(/\.(?=\d{3}(?:\D|$))/g,"").replace(",",".");const n=Number(m);return Number.isFinite(n)?n:null}
function compact(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]/gi,"").toUpperCase()}
function demoFrom(el){return /demo|treino|practice|virtual/i.test(text(el))}
function expiry5(el){const t=text(el).toLowerCase();return /(^|\D)5\s*(min|m)\b/.test(t)||/00:?05:?00/.test(t)}

async function quickSelectorStates(){
  const s=await selectors(),saved=(await chrome.storage.local.get(["mvCalibrationValidation"])).mvCalibrationValidation;
  const useSaved=saved&&Date.now()-Number(saved.at||0)<300000?saved.states:null;
  const states={};
  for(const k of CAL_KEYS){
    if(!s[k]){states[k]={status:"pending",configured:false,found:false};continue}
    if(useSaved?.[k]){states[k]=useSaved[k];continue}
    if(k==="assetSearch"){states[k]={status:"ready",configured:true,found:null};continue}
    const found=!!q(s[k]);
    states[k]={status:found?"ready":"broken",configured:true,found};
  }
  return states;
}

async function validateCalibration(){
  const s=await selectors(),states={};
  for(const k of CAL_KEYS){
    if(!s[k])states[k]={status:"pending",configured:false,found:false};
    else if(k!=="assetSearch"){
      const found=!!q(s[k]);states[k]={status:found?"ready":"broken",configured:true,found};
    }
  }
  if(s.assetSearch){
    let found=false;
    const button=q(s.assetButton);
    if(button){
      button.click();await sleep(260);
      found=!!q(s.assetSearch);
      document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
      await sleep(60);
    }
    states.assetSearch={status:found?"ready":"broken",configured:true,found};
  }else states.assetSearch={status:"pending",configured:false,found:false};
  const result={at:Date.now(),states};
  await chrome.storage.local.set({mvCalibrationValidation:result});
  return {ok:true,...result};
}

async function writeTest(test){await chrome.storage.local.set({mvCalibrationTest:test})}
function flash(el,kind="ok"){
  if(!el)return;
  const oldOutline=el.style.outline,oldOffset=el.style.outlineOffset,oldTransition=el.style.transition;
  el.style.transition="outline-color .18s ease";
  el.style.outline=kind==="ok"?"3px solid #58ef91":"3px solid #ff7282";
  el.style.outlineOffset="3px";
  setTimeout(()=>{el.style.outline=oldOutline;el.style.outlineOffset=oldOffset;el.style.transition=oldTransition},650);
}
async function runCalibrationTest(delayMs=900){
  const delay=Math.max(450,Math.min(2500,Number(delayMs)||900));
  const s=await selectors(),results=[];
  const test={running:true,startedAt:Date.now(),completed:0,total:8,current:null,steps:results};
  await writeTest(test);
  const record=async(key,label,fn)=>{
    test.current=key;await writeTest({...test,steps:[...results]});
    let ok=false,detail="";
    try{const r=await fn();ok=!!r.ok;detail=String(r.detail||"")}catch(e){detail=String(e?.message||e)}
    results.push({key,label,ok,detail,at:Date.now()});
    test.completed=results.length;
    await writeTest({...test,steps:[...results]});
    await sleep(delay);
  };
  await record("demoBadge","Conta DEMO",async()=>{
    const el=q(s.demoBadge),ok=!!el&&demoFrom(el);flash(el,ok?"ok":"bad");
    return{ok,detail:ok?"Conta DEMO reconhecida":"Elemento não encontrado ou conta DEMO não confirmada"};
  });
  await record("balance","Saldo",async()=>{
    const el=q(s.balance),value=parseMoney(text(el)),ok=!!el&&value!==null;flash(el,ok?"ok":"bad");
    return{ok,detail:ok?("Saldo lido: "+value.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})):"Não consegui ler o saldo"};
  });
  await record("expiryDisplay","Expiração 5 min",async()=>{
    const el=q(s.expiryDisplay),ok=!!el&&expiry5(el);flash(el,ok?"ok":"bad");
    return{ok,detail:ok?"5 minutos confirmado":"Expiração não está em 5 minutos ou elemento mudou"};
  });
  await record("assetDisplay","Ativo atual",async()=>{
    const el=q(s.assetDisplay),value=text(el),ok=!!el&&!!value;flash(el,ok?"ok":"bad");
    return{ok,detail:ok?("Ativo lido: "+value):"Não consegui ler o ativo atual"};
  });
  await record("assetButton","Seletor de ativo",async()=>{
    const el=q(s.assetButton);if(!el)return{ok:false,detail:"Seletor não encontrado"};
    flash(el,"ok");el.click();await sleep(Math.max(300,delay*.55));
    return{ok:true,detail:"Seletor abriu corretamente"};
  });
  await record("assetSearch","Busca de ativo",async()=>{
    const el=q(s.assetSearch);
    if(!el){document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));return{ok:false,detail:"Campo de busca não apareceu"}}
    flash(el,"ok");el.focus();
    const current=text(q(s.assetDisplay));
    if(current){setInput(el,current);await sleep(Math.max(250,delay*.35));setInput(el,"")}
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
    return{ok:true,detail:"Busca abriu, recebeu texto e respondeu"};
  });
  await record("buyButton","Botão Comprar",async()=>{
    const el=q(s.buyButton),ok=!!el&&visible(el)&&!el.disabled;flash(el,ok?"ok":"bad");el?.focus?.();
    return{ok,detail:ok?"Botão encontrado e habilitado — ordem NÃO enviada":"Botão não encontrado ou desabilitado"};
  });
  await record("sellButton","Botão Vender",async()=>{
    const el=q(s.sellButton),ok=!!el&&visible(el)&&!el.disabled;flash(el,ok?"ok":"bad");el?.focus?.();
    return{ok,detail:ok?"Botão encontrado e habilitado — ordem NÃO enviada":"Botão não encontrado ou desabilitado"};
  });
  const states={};
  for(const r of results)states[r.key]={status:r.ok?"ready":"broken",configured:!!s[r.key],found:r.ok};
  const validation={at:Date.now(),states};await chrome.storage.local.set({mvCalibrationValidation:validation});
  const passed=results.filter(x=>x.ok).length;
  const final={running:false,startedAt:test.startedAt,finishedAt:Date.now(),completed:8,total:8,current:null,passed,failed:8-passed,steps:results};
  await writeTest(final);
  return{ok:passed===8,...final};
}

async function diagnostics(){
  const s=await selectors(),demo=q(s.demoBadge),bal=q(s.balance),exp=q(s.expiryDisplay),asset=q(s.assetDisplay);
  const selectorStates=await quickSelectorStates();
  return{
    demoConfirmed:!!demo&&demoFrom(demo),
    expiry5m:!!exp&&expiry5(exp),
    balance:parseMoney(text(bal)),
    currentSymbol:text(asset)||null,
    calibratedTotal:CAL_KEYS.filter(k=>!!s[k]).length,
    selectorStates,
    availableSymbols:lastAvailable.available,
    platformAvailability:lastAvailable
  };
}

async function discoverAvailable(symbols){
  const s=await selectors();
  if(!s.assetButton||!s.assetSearch)return {ok:false,error:"Calibre Seletor de ativo e Busca de ativo.",available:lastAvailable.available};
  const button=q(s.assetButton);if(!button)return {ok:false,error:"Seletor de ativo não encontrado.",available:lastAvailable.available};
  button.click();await sleep(300);
  let input=q(s.assetSearch);if(!input){document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));return {ok:false,error:"Busca de ativo não encontrada.",available:lastAvailable.available}}
  const available=[];
  for(const symbol of symbols.slice(0,20)){
    setInput(input,symbol);await sleep(180);
    const found=findVisibleSymbol(symbol,input);
    if(found)available.push(symbol);
  }
  setInput(input,"");document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await sleep(80);
  lastAvailable={available,checkedAt:Date.now(),configured:symbols.length};
  return {ok:true,...lastAvailable};
}

function findVisibleSymbol(symbol,input){
  const want=compact(symbol),root=input.closest('[role="dialog"],.modal,.dropdown,.popover')||document.body;
  const nodes=[...root.querySelectorAll("button,[role=option],[role=button],li,tr,a,div,span")];
  return nodes.find(el=>visible(el)&&compact(text(el)).includes(want))||null;
}
function setInput(input,value){
  const desc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");
  desc?.set?.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));
}
async function switchAsset(symbol){
  const s=await selectors(),current=q(s.assetDisplay);if(compact(text(current))===compact(symbol))return true;
  const btn=q(s.assetButton);if(!btn)throw new Error("Seletor de ativo não encontrado.");
  btn.click();await sleep(260);
  const input=q(s.assetSearch);if(!input)throw new Error("Busca de ativo não encontrada.");
  setInput(input,symbol);await sleep(220);
  const option=findVisibleSymbol(symbol,input);if(!option)throw new Error(`Não encontrei ${symbol} na lista disponível da Hezilex.`);
  option.click();await sleep(450);
  const after=q(s.assetDisplay);return compact(text(after)).includes(compact(symbol));
}

async function demoTrade(p){
  if(!armed)throw new Error("Execução DEMO não está armada.");
  const s=await selectors(),d=await diagnostics();
  if(!d.demoConfirmed)throw new Error("Execução bloqueada: conta DEMO não confirmada.");
  if(!d.expiry5m)throw new Error("Execução bloqueada: expiração de 5 min não confirmada.");
  if(!["BUY","SELL"].includes(String(p.direction).toUpperCase()))throw new Error("Direção inválida.");
  if(!p.symbol)throw new Error("Ativo ausente.");
  const ok=await switchAsset(String(p.symbol));if(!ok)throw new Error("Cliquei no ativo, mas não consegui confirmar a troca.");
  const d2=await diagnostics();if(!d2.demoConfirmed||!d2.expiry5m)throw new Error("Proteção DEMO/5m falhou após troca de ativo.");
  const target=q(String(p.direction).toUpperCase()==="BUY"?s.buyButton:s.sellButton);
  if(!target||!visible(target))throw new Error("Botão de compra/venda não encontrado.");
  target.click();
  await chrome.storage.local.set({mvLastDemoAction:{symbol:p.symbol,direction:p.direction,at:Date.now(),referencePrice:p.reference_price||null,confidence:p.confidence||null}});
  return {ok:true,symbol:p.symbol,direction:p.direction,balanceBefore:d2.balance};
}
})();