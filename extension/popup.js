const $=id=>document.getElementById(id);let timer;
init();
async function init(){bind();await refresh();timer=setInterval(refresh,12000)}
function bind(){
 $("sync").onclick=async()=>{await chrome.runtime.sendMessage({type:"MV_BRIDGE_SYNC"}).catch(()=>null);await refresh()};
 $("arm").onclick=async()=>{await sendPage({type:"START"});await refresh()};
 $("stop").onclick=async()=>{await sendPage({type:"STOP"});await refresh()};
 $("copyId").onclick=()=>copy("installId");$("copyToken").onclick=()=>copy("bridgeToken");
 document.querySelectorAll("[data-cal]").forEach(b=>b.onclick=()=>startCalibration(b.dataset.cal));
}
async function refresh(){
 const info=await chrome.runtime.sendMessage({type:"GET_MV_BRIDGE_INFO"}).catch(()=>null);
 const page=await sendPage({type:"GET_STATUS"});
 const d=info?.data||{},h=d.health||{},p=page?.diagnostics||{};
 $("installId").value=d.installId||"";$("bridgeToken").value=d.bridgeToken||"";
 $("central").textContent=h.claimed?"Vinculada":h.ok?"Registrada":"Offline";$("central").className="v "+(h.claimed?"ok":h.ok?"warn":"bad");
 $("centralMeta").textContent=h.claimed?"site pode comandar a ponte":"vincule pelo site";
 $("page").textContent=page?.ok?"Conectada":"Não conectada";$("page").className="v "+(page?.ok?"ok":"bad");$("pageMeta").textContent=p.currentSymbol||"Abra/recarregue a Traderoom";
 $("demo").textContent=p.demoConfirmed?"DEMO ✓":"DEMO ?";$("demo").className="v "+(p.demoConfirmed?"ok":"warn");$("demoMeta").textContent=p.expiry5m?"5 min ✓":"confirme expiração 5 min";
 $("calState").textContent=(p.calibratedTotal||d.selectorCount||0)+"/8";
 const rev=d.cloudCalibration?.revision||h.calibrationRevision;
 $("calMeta").textContent=rev?("NUVEM ✓ · revisão "+rev):(d.legacyMigration?.reused_selectors?"migração local pronta":"aguardando sincronização");
 $("runPill").textContent=page?.running?"ARMADA":"PARADA";$("runPill").className="pill "+(page?.running?"ok":"");
}
async function sendPage(msg){const tabs=await chrome.tabs.query({active:true,currentWindow:true});const t=tabs[0];if(!t?.id)return null;try{return await chrome.tabs.sendMessage(t.id,msg)}catch{return null}}
async function copy(id){const v=$(id).value;if(v)await navigator.clipboard.writeText(v)}

async function startCalibration(kind){
 const tabs=await chrome.tabs.query({active:true,currentWindow:true});
 const t=tabs[0];if(!t?.id)return;
 chrome.tabs.sendMessage(t.id,{type:"CALIBRATE",kind}).catch(()=>{});
 setTimeout(()=>window.close(),60);
}
