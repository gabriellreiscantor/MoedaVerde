const KEY="mvSelectors";
const CAL_KEYS=["demoBadge","balance","expiryDisplay","buyButton","sellButton","assetButton","assetDisplay","assetSearch"];
let armed=false,lastAvailable={available:[],checkedAt:0};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
chrome.storage.local.get(["mvArmed"]).then(s=>{armed=!!s.mvArmed}).catch(()=>{});

chrome.runtime.onMessage.addListener((msg,_s,reply)=>{
  (async()=>{
    if(msg?.type==="CALIBRATE") return reply(await calibrate(msg.kind));
    if(msg?.type==="GET_STATUS") return reply({ok:true,running:armed,diagnostics:await diagnostics()});
    if(msg?.type==="VERIFY_CALIBRATION") return reply({ok:true,calibration:await verifyCalibration()});
    if(msg?.type==="START") {armed=true;await chrome.storage.local.set({mvArmed:true});return reply({ok:true})}
    if(msg?.type==="STOP") {armed=false;await chrome.storage.local.set({mvArmed:false});return reply({ok:true})}
    if(msg?.type==="SCAN_NOW") return reply({ok:true,diagnostics:await diagnostics()});
    if(msg?.type==="DISCOVER_AVAILABLE") return reply(await discoverAvailable(msg.symbols||[]));
    if(msg?.type==="DEMO_TRADE") return reply(await demoTrade(msg.payload||{}));
    reply({ok:false,error:"Mensagem desconhecida"});
  })().catch(e=>reply({ok:false,error:String(e?.message||e)}));
  return true;
});

async function selectors(){return (await chrome.storage.local.get([KEY]))[KEY]||{}}
async function calibrate(kind){
  return new Promise(resolve=>{
    const handler=async e=>{
      e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
      document.removeEventListener("click",handler,true);
      const sel=cssSelector(e.target),all=await selectors();all[kind]=sel;await chrome.storage.local.set({[KEY]:all});
      chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>{});
      resolve({ok:true,kind,selector:sel});
    };
    document.addEventListener("click",handler,true);
  });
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

async function diagnostics(){
  const s=await selectors(),demo=q(s.demoBadge),bal=q(s.balance),exp=q(s.expiryDisplay),asset=q(s.assetDisplay);
  return{
    demoConfirmed:!!demo&&demoFrom(demo),
    expiry5m:!!exp&&expiry5(exp),
    balance:parseMoney(text(bal)),
    currentSymbol:text(asset)||null,
    calibratedTotal:CAL_KEYS.filter(k=>!!s[k]).length,
    availableSymbols:lastAvailable.available,
    platformAvailability:lastAvailable
  };
}

async function discoverAvailable(symbols){
  const s=await selectors();
  if(!s.assetButton||!s.assetSearch)return {ok:false,error:"Calibre Seletor ativo e Busca ativo.",available:lastAvailable.available};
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
  if(!armed)throw new Error("Bridge não está armada.");
  const s=await selectors(),d=await diagnostics();
  if(!d.demoConfirmed)throw new Error("Execução bloqueada: conta DEMO não confirmada.");
  if(!d.expiry5m)throw new Error("Execução bloqueada: expiração de 5 min não confirmada.");
  if(!["BUY","SELL"].includes(String(p.direction).toUpperCase()))throw new Error("Direção inválida.");
  if(!p.symbol)throw new Error("Ativo ausente.");
  const ok=await switchAsset(String(p.symbol));if(!ok)throw new Error("Cliquei no ativo, mas não consegui confirmar a troca.");
  const d2=await diagnostics();if(!d2.demoConfirmed||!d2.expiry5m)throw new Error("Guard DEMO/5m falhou após troca de ativo.");
  const target=q(String(p.direction).toUpperCase()==="BUY"?s.buyButton:s.sellButton);
  if(!target||!visible(target))throw new Error("Botão de compra/venda não encontrado.");
  target.click();
  await chrome.storage.local.set({mvLastDemoAction:{symbol:p.symbol,direction:p.direction,at:Date.now(),referencePrice:p.reference_price||null,confidence:p.confidence||null}});
  return {ok:true,symbol:p.symbol,direction:p.direction,balanceBefore:d2.balance};
}

async function verifyCalibration(){
  const s=await selectors(),states={};
  for(const key of CAL_KEYS){
    if(!s[key]){states[key]="missing";continue}
    if(q(s[key])){states[key]="ok";continue}
    states[key]="broken";
  }

  // A busca de ativos pode existir somente quando o seletor está aberto.
  if(s.assetSearch&&states.assetSearch==="broken"&&s.assetButton){
    const button=q(s.assetButton);
    if(button){
      try{
        button.click();await sleep(180);
        states.assetSearch=q(s.assetSearch)?"ok":"broken";
        document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
        await sleep(60);
      }catch{}
    }
  }
  return {states,total:CAL_KEYS.length,ok:Object.values(states).filter(v=>v==="ok").length};
}
