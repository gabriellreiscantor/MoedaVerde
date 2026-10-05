const SUPABASE_URL="https://orobapuvftxknyxtouks.supabase.co";
const KEY="sb_publishable_Z6czo8zBCg5-Dw0lvD1Uvg_UHw5AM0r";
const BRIDGE=SUPABASE_URL+"/functions/v1/mv-extension-bridge";
const ALARM="mv-sync";
const PLATFORM_KEY="hezilex";
const PAGE_KEY="traderoom";

chrome.runtime.onInstalled.addListener(details=>{
  start();
  if(details?.reason==="update")reloadHezilexTabs().catch(()=>{});
});
chrome.runtime.onStartup.addListener(()=>start());
chrome.alarms.onAlarm.addListener(a=>{if(a.name===ALARM)safeSync().catch(()=>{})});
chrome.runtime.onMessage.addListener((m,_s,reply)=>{
  if(m?.type==="GET_MV_BRIDGE_INFO"){info().then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
  if(m?.type==="MV_BRIDGE_SYNC"){safeSync().then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
  if(m?.type==="MV_PAGE_ACTION"){pageMessage(m.message||{}).then(data=>reply(data||{ok:false,error:"Hezilex não respondeu."})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
  if(m?.type==="MV_OPEN_HEZILEX"){openHezilex().then(data=>reply(data)).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
  if(m?.type==="MV_TELEMETRY"){sendTelemetry(m.event||{}).then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true}
});

start();

async function start(){
  await migrateLegacyLocal();
  await ensureIdentity();
  chrome.alarms.create(ALARM,{periodInMinutes:.5});
  setTimeout(()=>safeSync().catch(()=>{}),1200);
}

async function migrateLegacyLocal(){
  const st=await chrome.storage.local.get(["config","installId","mvSelectors","mvInstallId","mvLegacyMigration"]);
  const patch={};
  if(!st.mvInstallId&&st.installId)patch.mvInstallId=st.installId;
  const legacySelectors=st.config?.selectors&&typeof st.config.selectors==="object"?st.config.selectors:null;
  const hasNew=st.mvSelectors&&Object.keys(st.mvSelectors).length;
  if(!hasNew&&legacySelectors&&Object.keys(legacySelectors).length)patch.mvSelectors={...legacySelectors};
  if(!st.mvLegacyMigration)patch.mvLegacyMigration={
    at:Date.now(),
    reused_install_id:!!st.installId,
    reused_selectors:!!(legacySelectors&&Object.keys(legacySelectors).length),
    source:"hezilex-ai-lab-v0.4.x"
  };
  if(Object.keys(patch).length)await chrome.storage.local.set(patch);
}

async function ensureIdentity(){
  const st=await chrome.storage.local.get(["mvInstallId","mvBridgeToken","installId"]);
  const installId=st.mvInstallId||st.installId||crypto.randomUUID();
  const token=st.mvBridgeToken||randomToken();
  const patch={};
  if(!st.mvInstallId)patch.mvInstallId=installId;
  if(!st.mvBridgeToken)patch.mvBridgeToken=token;
  if(Object.keys(patch).length)await chrome.storage.local.set(patch);
  return{installId,token};
}
function randomToken(){
  const b=new Uint8Array(32);crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function bridge(action,payload={}){
  const {installId,token}=await ensureIdentity();
  const r=await fetch(BRIDGE,{
    method:"POST",
    headers:{"apikey":KEY,"Content-Type":"application/json"},
    body:JSON.stringify({action,install_id:installId,bridge_token:token,...payload}),
    cache:"no-store"
  });
  const j=await r.json().catch(()=>({}));
  if(!r.ok||j.error)throw new Error(j.error||("Bridge "+r.status));
  return j;
}
async function hezilexTab(){
  const t=await chrome.tabs.query({url:["*://hezilex.com/*","*://*.hezilex.com/*"]});
  return t.find(x=>x.active)||t[0]||null;
}
async function reloadHezilexTabs(){
  const tabs=await chrome.tabs.query({url:["*://hezilex.com/*","*://*.hezilex.com/*"]});
  await Promise.all(tabs.filter(t=>t.id).map(t=>chrome.tabs.reload(t.id).catch(()=>{})));
}
async function sendTelemetry(event){
  return await bridge("telemetry",{
    event_type:String(event.event_type||"extension_event"),
    step:event.step??null,
    ok:event.ok===true?true:event.ok===false?false:null,
    message:event.message??null,
    details:event.details&&typeof event.details==="object"?event.details:{},
    extension_version:chrome.runtime.getManifest().version
  });
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function pageMessage(msg){
  const t=await hezilexTab();
  if(!t?.id)return {ok:false,error:"Abra a Traderoom da Hezilex."};
  let result;
  try{result=await chrome.tabs.sendMessage(t.id,msg)}
  catch{
    try{
      await chrome.scripting.executeScript({target:{tabId:t.id},files:["content.js"]});
      await wait(120);
      result=await chrome.tabs.sendMessage(t.id,msg);
    }catch{return {ok:false,error:"Não consegui conectar à Hezilex. Recarregue a página uma vez."}}
  }
  if(msg?.type==="CALIBRATE"&&result?.ok){
    await chrome.tabs.update(t.id,{active:true}).catch(()=>{});
    if(t.windowId)await chrome.windows.update(t.windowId,{focused:true}).catch(()=>{});
  }
  return result;
}
async function openHezilex(){
  const t=await hezilexTab();
  if(t?.id){
    await chrome.tabs.update(t.id,{active:true});
    if(t.windowId)await chrome.windows.update(t.windowId,{focused:true}).catch(()=>{});
    return {ok:true,reused:true};
  }
  const created=await chrome.tabs.create({url:"https://app.hezilex.com/traderoom",active:true});
  return {ok:true,created:!!created?.id};
}

async function safeSync(){
  try{return await sync()}
  catch(e){
    const prev=(await chrome.storage.local.get(["mvBridgeHealth"])).mvBridgeHealth||{};
    await chrome.storage.local.set({mvBridgeHealth:{...prev,ok:false,lastAttempt:Date.now(),lastError:String(e?.message||e)}});
    throw e;
  }
}
async function sync(){
  await migrateLegacyLocal();
  const reg=await bridge("register");
  const st=await chrome.storage.local.get([
    "mvCentralSettings","mvAvailable","mvAvailableAt","mvOpenTrade",
    "mvSelectors","mvLegacyMigration","mvCloudCalibration","mvCalibrationReadyForUpload","mvCalibrationDirty","mvCalibrationDirtyKeys"
  ]);
  let settings=st.mvCentralSettings||null;
  let page=await pageMessage({type:"GET_STATUS"});

  if(page?.ok&&settings?.symbols&&(!st.mvAvailableAt||Date.now()-st.mvAvailableAt>300000)){
    const a=await pageMessage({type:"DISCOVER_AVAILABLE",symbols:settings.symbols});
    if(a?.ok){
      await chrome.storage.local.set({mvAvailable:a.available||[],mvAvailableAt:Date.now()});
      st.mvAvailable=a.available||[];st.mvAvailableAt=Date.now();
      page=await pageMessage({type:"GET_STATUS"})||page;
    }
  }

  await settleOpenTrade(st.mvOpenTrade,page?.diagnostics||null);
  const local=await chrome.storage.local.get([
    "mvAvailable","mvAvailableAt","mvOpenTrade","mvSelectors","mvLegacyMigration","mvCloudCalibration","mvCalibrationReadyForUpload","mvCalibrationDirty","mvCalibrationDirtyKeys"
  ]);
  const d=page?.diagnostics||{};
  const selectors=local.mvSelectors&&typeof local.mvSelectors==="object"?local.mvSelectors:{};

  const payload={
    page_key:PAGE_KEY,
    calibration:local.mvCalibrationReadyForUpload&&Object.keys(selectors).length?{
      platform_key:PLATFORM_KEY,
      page_key:PAGE_KEY,
      profile_key:"default",
      selectors,
      asset_aliases:{},
      metadata:{
        selector_count:8,
        optional_selector_count:["expiryMinus","expiryPlus","stakeDisplay"].filter(k=>!!selectors[k]).length,
        url:"https://app.hezilex.com/traderoom",
        legacy_migration:local.mvLegacyMigration||null,
        extension_version:chrome.runtime.getManifest().version
      }
    }:null,
    status:{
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
      last_message:page?.ok?"MoedaVerde sincronizada":"Abra a Traderoom Hezilex",
      metadata:{
        platform_key:PLATFORM_KEY,
        page_key:PAGE_KEY,
        content_version:page?.contentVersion||d.contentVersion||null,
        calibrated:Number(d.operationalTotal??d.calibratedTotal??0),
        availableSymbols:local.mvAvailable||d.availableSymbols||[],
        platformAvailability:{
          available:local.mvAvailable||d.availableSymbols||[],
          checkedAt:local.mvAvailableAt||0
        },
        openTrade:local.mvOpenTrade?{
          symbol:local.mvOpenTrade.symbol,
          direction:local.mvOpenTrade.direction,
          expiresAt:local.mvOpenTrade.expiresAt
        }:null
      }
    }
  };

  const data=await bridge("sync",payload);

  if(data.settings){
    settings=data.settings;
    await chrome.storage.local.set({mvCentralSettings:settings});
  }

  if(local.mvCalibrationReadyForUpload){
    await chrome.storage.local.set({mvCalibrationReadyForUpload:false});
  }

  if(data.calibration?.selectors&&Object.keys(data.calibration.selectors).length){
    const cloudRevision=Number(data.calibration.revision||0);
    const localRevision=Number(local.mvCloudCalibration?.revision||0);
    if(cloudRevision>=localRevision){
      const dirtyKeys=new Set(local.mvCalibrationDirtyKeys||[]);
      const merged={...(local.mvSelectors||{})};
      for(const [key,value] of Object.entries(data.calibration.selectors)){
        if(!dirtyKeys.has(key))merged[key]=value;
      }
      await chrome.storage.local.set({
        mvSelectors:merged,
        mvCloudCalibration:{
          platform_key:data.calibration.platform_key,
          page_key:data.calibration.page_key,
          revision:cloudRevision,
          verified_at:data.calibration.verified_at||null,
          updated_at:data.calibration.updated_at||null,
          synced_at:Date.now()
        }
      });
    }
  }

  for(const cmd of data.commands||[])await processCommand(cmd);

  const cloud=await chrome.storage.local.get(["mvCloudCalibration"]);
  await chrome.storage.local.set({
    mvBridgeHealth:{
      ok:true,
      claimed:!!data.claimed,
      lastSuccess:Date.now(),
      lastError:null,
      lastAttempt:Date.now(),
      platform:data.platform||PLATFORM_KEY,
      calibrationRevision:cloud.mvCloudCalibration?.revision||data.calibration?.revision||null
    }
  });

  return{
    claimed:!!data.claimed,
    registered:!!reg,
    calibrationRevision:cloud.mvCloudCalibration?.revision||data.calibration?.revision||null
  };
}

async function processCommand(cmd){
  try{
    let res;
    if(cmd.command_type==="START_DEMO")res=await pageMessage({type:"START"});
    else if(cmd.command_type==="STOP_DEMO")res=await pageMessage({type:"STOP"});
    else if(cmd.command_type==="SCAN_NOW")res=await pageMessage({type:"SCAN_NOW"});
    else if(cmd.command_type==="PREPARE_DEMO_TRADE"){
      res=await pageMessage({
        type:"DEMO_TRADE",
        payload:{
          symbol:cmd.symbol,
          direction:cmd.direction,
          expiry_seconds:cmd.expiry_seconds,
          confidence:cmd.confidence_score,
          ...(cmd.payload||{})
        }
      });
      if(res?.ok){
        const now=Date.now();
        const open={
          id:cmd.id,
          symbol:cmd.symbol,
          direction:cmd.direction,
          probability:Number(cmd.confidence_score||0),
          beforeBalance:Number.isFinite(res.balanceBefore)?res.balanceBefore:null,
          openedAt:now,
          expiresAt:now+Number(cmd.expiry_seconds||300)*1000,
          meta:cmd.payload||{}
        };
        await chrome.storage.local.set({mvOpenTrade:open});
      }
    }else throw new Error("Comando não suportado.");

    if(!res?.ok)throw new Error(res?.error||"Traderoom não respondeu.");
    await bridge("complete",{command_id:cmd.id,ok:true});
  }catch(e){
    await bridge("complete",{command_id:cmd.id,ok:false,error:String(e?.message||e)}).catch(()=>{});
  }
}

async function settleOpenTrade(open,d){
  if(!open||Date.now()<Number(open.expiresAt||0)+15000||!d)return;
  const after=Number.isFinite(d.balance)?d.balance:null;
  const before=Number.isFinite(open.beforeBalance)?open.beforeBalance:null;
  let pnl=null,result="UNKNOWN";
  if(before!==null&&after!==null){
    pnl=after-before;
    result=pnl>0?"WIN":pnl<0?"LOSS":"FLAT";
  }
  const identity=await ensureIdentity();
  await insertDemoAction({
    client_event_id:identity.installId+":demo:"+open.id,
    install_id:identity.installId,
    symbol:open.symbol,
    direction:open.direction,
    confidence_score:open.probability,
    stake:null,
    before_balance:before,
    after_balance:after,
    pnl,
    result,
    opened_at:new Date(open.openedAt).toISOString(),
    expires_at:new Date(open.expiresAt).toISOString(),
    settled_at:new Date().toISOString(),
    metadata:{...(open.meta||{}),source:"moedaverde_bridge",platform_key:PLATFORM_KEY}
  }).catch(()=>{});
  await chrome.storage.local.remove("mvOpenTrade");
}

async function insertDemoAction(row){
  const r=await fetch(SUPABASE_URL+"/rest/v1/lab_demo_actions",{
    method:"POST",
    headers:{"apikey":KEY,"Content-Type":"application/json","Prefer":"return=minimal"},
    body:JSON.stringify(row)
  });
  if(!r.ok){
    const t=await r.text();
    if(!t.includes("23505"))throw new Error("Supabase "+r.status);
  }
}

async function info(){
  const id=await ensureIdentity();
  const st=await chrome.storage.local.get([
    "mvBridgeHealth","mvCentralSettings","mvAvailable","mvCloudCalibration","mvLegacyMigration","mvSelectors"
  ]);
  return{
    installId:id.installId,
    bridgeToken:id.token,
    health:st.mvBridgeHealth||{ok:false,claimed:false},
    settings:st.mvCentralSettings||null,
    available:st.mvAvailable||[],
    cloudCalibration:st.mvCloudCalibration||null,
    selectorCount:Object.keys(st.mvSelectors||{}).length,
    selectorKeys:Object.keys(st.mvSelectors||{}),
    legacyMigration:st.mvLegacyMigration||null
  };
}
