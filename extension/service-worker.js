const SUPABASE_URL="https://orobapuvftxknyxtouks.supabase.co";
const KEY="sb_publishable_Z6czo8zBCg5-Dw0lvD1Uvg_UHw5AM0r";
const BRIDGE=SUPABASE_URL+"/functions/v1/mv-extension-bridge";
const ALARM="mv-sync";

chrome.runtime.onInstalled.addListener(()=>start());
chrome.runtime.onStartup.addListener(()=>start());
chrome.alarms.onAlarm.addListener(a=>{if(a.name===ALARM)sync().catch(()=>{})});
chrome.runtime.onMessage.addListener((m,_s,reply)=>{
  if(m?.type==="GET_MV_BRIDGE_INFO"){info().then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
  if(m?.type==="MV_BRIDGE_SYNC"){sync().then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
});
start();

async function start(){await ensureIdentity();chrome.alarms.create(ALARM,{periodInMinutes:.5});setTimeout(()=>sync().catch(()=>{}),1200)}
async function ensureIdentity(){
  const st=await chrome.storage.local.get(["mvInstallId","mvBridgeToken"]);
  const installId=st.mvInstallId||crypto.randomUUID(),token=st.mvBridgeToken||randomToken();
  if(!st.mvInstallId||!st.mvBridgeToken)await chrome.storage.local.set({mvInstallId:installId,mvBridgeToken:token});
  return{installId,token};
}
function randomToken(){const b=new Uint8Array(32);crypto.getRandomValues(b);return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
async function bridge(action,payload={}){
  const {installId,token}=await ensureIdentity();
  const r=await fetch(BRIDGE,{method:"POST",headers:{"apikey":KEY,"Content-Type":"application/json"},body:JSON.stringify({action,install_id:installId,bridge_token:token,...payload}),cache:"no-store"});
  const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||("Bridge "+r.status));return j;
}
async function hezilexTab(){const t=await chrome.tabs.query({url:["*://hezilex.com/*","*://*.hezilex.com/*"]});return t.find(x=>x.active)||t[0]||null}
async function pageMessage(msg){const t=await hezilexTab();if(!t?.id)return null;try{return await chrome.tabs.sendMessage(t.id,msg)}catch{return null}}

async function sync(){
  const reg=await bridge("register");
  const st=await chrome.storage.local.get(["mvCentralSettings","mvAvailable","mvAvailableAt","mvOpenTrade"]);
  let settings=st.mvCentralSettings||null;
  let page=await pageMessage({type:"GET_STATUS"});
  if(page?.ok&&settings?.symbols&&(!st.mvAvailableAt||Date.now()-st.mvAvailableAt>300000)){
    const a=await pageMessage({type:"DISCOVER_AVAILABLE",symbols:settings.symbols});
    if(a?.ok){await chrome.storage.local.set({mvAvailable:a.available||[],mvAvailableAt:Date.now()});st.mvAvailable=a.available||[];st.mvAvailableAt=Date.now();page=await pageMessage({type:"GET_STATUS"})||page}
  }
  await settleOpenTrade(st.mvOpenTrade,page?.diagnostics||null);
  const local=await chrome.storage.local.get(["mvAvailable","mvAvailableAt","mvOpenTrade"]);
  const d=page?.diagnostics||{};
  const payload={status:{
    extension_version:chrome.runtime.getManifest().version,
    running:!!page?.running,
    api_connected:false,
    supabase_connected:true,
    is_demo:d.demoConfirmed===true,
    expiry_minutes:d.expiry5m?5:null,
    current_symbol:d.currentSymbol||null,
    balance:Number.isFinite(d.balance)?d.balance:null,
    pending_predictions:0,
    resolved_predictions:0,
    synced_events:0,
    queue_size:0,
    last_message:page?.ok?"Bridge sincronizada":"Abra a Traderoom Hezilex",
    metadata:{
      calibrated:d.calibratedTotal||0,
      availableSymbols:local.mvAvailable||d.availableSymbols||[],
      platformAvailability:{available:local.mvAvailable||d.availableSymbols||[],checkedAt:local.mvAvailableAt||0},
      openTrade:local.mvOpenTrade?{symbol:local.mvOpenTrade.symbol,direction:local.mvOpenTrade.direction,expiresAt:local.mvOpenTrade.expiresAt}:null
    }
  }};
  const data=await bridge("sync",payload);
  if(data.settings){settings=data.settings;await chrome.storage.local.set({mvCentralSettings:settings})}
  for(const cmd of data.commands||[])await processCommand(cmd);
  await chrome.storage.local.set({mvBridgeHealth:{ok:true,claimed:!!data.claimed,lastSuccess:Date.now(),lastError:null}});
  return{claimed:!!data.claimed,registered:!!reg};
}

async function processCommand(cmd){
  try{
    let res;
    if(cmd.command_type==="START_DEMO")res=await pageMessage({type:"START"});
    else if(cmd.command_type==="STOP_DEMO")res=await pageMessage({type:"STOP"});
    else if(cmd.command_type==="SCAN_NOW")res=await pageMessage({type:"SCAN_NOW"});
    else if(cmd.command_type==="PREPARE_DEMO_TRADE"){
      res=await pageMessage({type:"DEMO_TRADE",payload:{symbol:cmd.symbol,direction:cmd.direction,expiry_seconds:cmd.expiry_seconds,confidence:cmd.confidence_score,...(cmd.payload||{})}});
      if(res?.ok){
        const now=Date.now(),open={id:cmd.id,symbol:cmd.symbol,direction:cmd.direction,probability:Number(cmd.confidence_score||0),beforeBalance:Number.isFinite(res.balanceBefore)?res.balanceBefore:null,openedAt:now,expiresAt:now+Number(cmd.expiry_seconds||300)*1000,meta:cmd.payload||{}};
        await chrome.storage.local.set({mvOpenTrade:open});
      }
    }else throw new Error("Comando não suportado.");
    if(!res?.ok)throw new Error(res?.error||"Traderoom não respondeu.");
    await bridge("complete",{command_id:cmd.id,ok:true});
  }catch(e){await bridge("complete",{command_id:cmd.id,ok:false,error:String(e?.message||e)}).catch(()=>{})}
}

async function settleOpenTrade(open,d){
  if(!open||Date.now()<Number(open.expiresAt||0)+15000||!d)return;
  const after=Number.isFinite(d.balance)?d.balance:null,before=Number.isFinite(open.beforeBalance)?open.beforeBalance:null;
  let pnl=null,result="UNKNOWN";
  if(before!==null&&after!==null){pnl=after-before;result=pnl>0?"WIN":pnl<0?"LOSS":"FLAT"}
  await insertDemoAction({
    client_event_id:(await ensureIdentity()).installId+":demo:"+open.id,
    install_id:(await ensureIdentity()).installId,
    symbol:open.symbol,direction:open.direction,confidence_score:open.probability,
    stake:null,before_balance:before,after_balance:after,pnl,result,
    opened_at:new Date(open.openedAt).toISOString(),expires_at:new Date(open.expiresAt).toISOString(),settled_at:new Date().toISOString(),
    metadata:{...(open.meta||{}),source:"moedaverde_bridge"}
  }).catch(()=>{});
  await chrome.storage.local.remove("mvOpenTrade");
}
async function insertDemoAction(row){
  const r=await fetch(SUPABASE_URL+"/rest/v1/lab_demo_actions",{method:"POST",headers:{"apikey":KEY,"Content-Type":"application/json","Prefer":"return=minimal"},body:JSON.stringify(row)});
  if(!r.ok){const t=await r.text();if(!t.includes("23505"))throw new Error("Supabase "+r.status)}
}
async function info(){const id=await ensureIdentity(),st=await chrome.storage.local.get(["mvBridgeHealth","mvCentralSettings","mvAvailable"]);return{installId:id.installId,bridgeToken:id.token,health:st.mvBridgeHealth||{ok:false,claimed:false},settings:st.mvCentralSettings||null,available:st.mvAvailable||[]}}
