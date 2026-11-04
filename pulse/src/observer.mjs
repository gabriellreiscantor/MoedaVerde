// Persistent event/signal collector, deliberately NOT a trade executor.
// Runs only on an always-on Node host; Supabase/Vercel are storage and UI.
// No orders and no private keys. With PULSE_EXECUTOR_MODE=dry_run, PASS signals
// are handed (off the hot path) to the quote-only DRY_RUN executor.
import { loadConfig } from "./config.mjs";
import { HotDecisionEngine } from "./decision.mjs";
import { AsyncColdSink } from "./sink.mjs";
import { PumpDevListener } from "./pumpdev-listener.mjs";
import { MockListener } from "./mock-listener.mjs";
import { PulseRegistrySync } from "./registry-sync.mjs";
import { selectProbeWallets } from "../../supabase/functions/pulse-benchmark-feeds/probe-rotation.mjs";
import {inspectObserverDeployment,prepareObserverStorage,startObserverHealth} from "./observer-service.mjs";
import {ObserverCoverage} from './observer-coverage.mjs';
import {ObserverLease} from './observer-lease.mjs';
import {ObserverOutbox} from './observer-outbox.mjs';
import {parseExecutorConfig} from './executor/dry-run-config.mjs';
import {createDryRunExecutor} from './executor/dry-run-executor.mjs';

const deployment=inspectObserverDeployment(process.env,{mock:process.argv.includes("--mock")});
if(process.argv.includes("--check")){
  console.log(JSON.stringify(deployment));
  process.exit(deployment.ready_to_start?0:1);
}
if(!deployment.ready_to_start){console.error(JSON.stringify(deployment));process.exit(1);}
let config;
try{config=loadConfig();}catch{console.error("OBSERVER_CORE_CONFIG_INVALID");process.exit(1);}
if (!config.mock && config.provider !== "pumpdev") throw new Error("Observer requires PULSE_PROVIDER=pumpdev");
if (!config.mock && process.env.PULSE_CONTINUOUS_SHADOW_ENABLED !== "true")
  throw new Error("Set PULSE_CONTINUOUS_SHADOW_ENABLED=true to explicitly run SHADOW observer");
if (config.mock && (config.supabaseBackendKey || config.userId || config.pumpDevApiKey))
  throw new Error("MOCK_CLOUD_WRITES_PROHIBITED");
const executorSetup=parseExecutorConfig(process.env,{mock:config.mock,eventLogPath:config.eventLogPath});
if(executorSetup.errors.length){
  console.error(JSON.stringify({component:"pulse-dry-run-executor",status:"CONFIG_INVALID",errors:executorSetup.errors}));
  process.exit(1);
}
const {DryRunTradePublisher}=await import('./executor/dry-run-remote.mjs');
const executor=executorSetup.mode==="dry_run"?await createDryRunExecutor(executorSetup.config,{
  publisher:new DryRunTradePublisher({supabaseUrl:config.supabaseUrl,supabaseBackendKey:config.supabaseBackendKey,userId:config.userId})
}):null;
const remoteConfigured=Boolean(config.supabaseUrl && config.supabaseBackendKey && config.userId);
const remotePartial=Boolean(config.supabaseUrl || config.supabaseBackendKey || config.userId);
if (!config.mock && remotePartial && !remoteConfigured)
  throw new Error("Partial Supabase backend configuration; refusing to start");

const lease=remoteConfigured&&!config.mock?new ObserverLease(config,{onChange:ownershipChanged}):null;
const sink=lease?new ObserverOutbox(config,{lease,onFatal:recoveryFailure}):new AsyncColdSink(config);
const engine=new HotDecisionEngine(config);
const counters={events:0,pass:0,skip:0};
const coverage=config.mock?null:new ObserverCoverage();
let shuttingDown=false,registry=null,syncBusy=false,lastRegistryState=null;
let listener,lastCapacity,ownershipGeneration=0,ownershipWork=Promise.resolve();
await prepareObserverStorage(config.eventLogPath);

function onTrade(event, receivedMonoNs) {
  // Per-event hot path does not fetch registry or database.
  if (shuttingDown || (lease&&!lease.valid()) || !config.walletMap.has(event.wallet)) return;
  counters.events++;
  coverage?.recordEvent(event.wallet);
  const decision=engine.decide(event,receivedMonoNs);
  if(decision.decision==="PASS")counters.pass++;else counters.skip++;
  // DRY_RUN executor work (RPC + quotes) never blocks the feed callback.
  if(executor)queueMicrotask(()=>{void executor.onEvent(event,decision);});
  const records=[{kind:"event",event,mode:config.mock?"MOCK":"SHADOW_EVENTS_ONLY"},
    {kind:"signal",signature:event.signature,wallet:event.wallet,mint:event.mint,decision,
      mode:config.mock?"MOCK":"SHADOW_EVENTS_ONLY"}];
  if(lease)sink.enqueueRecords(records);
  else for(const record of records)sink.enqueue(record);
}

function createListener(){return config.mock?new MockListener(config,onTrade):new PumpDevListener(config,onTrade,{onState:state=>{
  coverage.setFeed(state);
  if(lastCapacity===state.capacity)return;
  lastCapacity=state.capacity;
  // Auth/tier changes reselect from the cache, without a database call in the feed callback.
  queueMicrotask(()=>{
    if(shuttingDown||syncBusy||(lease&&!lease.valid()))return;
    try{applySelection(currentSelection());}
    catch{applySelection({selected:[],eligible:[],healthy:false,registryComplete:false});}
  });
}});}
listener=createListener();
lastCapacity=listener.capacity;
if (remoteConfigured) {
  registry=new PulseRegistrySync({
    url:config.supabaseUrl,key:config.supabaseBackendKey,userId:config.userId,
    refreshMs:60000,staleMs:180000
  });
} else if (!config.mock && !config.wallets.some(w=>w.enabled&&["B","C"].includes(w.category))) {
  throw new Error("No enabled local B/C wallets or Supabase registry credentials");
}

function currentSelection() {
  if(registry)return registry.selection(listener.capacity);
  const result=selectProbeWallets(config.wallets,Math.floor(Date.now()/120000),Math.max(1,listener.capacity));
  if(listener.capacity===0)result.selected=[];
  return {...result,healthy:true,eligible:selectProbeWallets(config.wallets,0,200).selected,
    registryComplete:config.wallets.length<200};
}
function applySelection(selection) {
  const next=new Map(selection.selected.map(w=>[String(w.address),{
    ...w,enabled:true,category:w.category,
    maxCopyLatencyMs:Number.isFinite(Number(w.max_copy_latency_ms))?
      Number(w.max_copy_latency_ms):Number(w.maxCopyLatencyMs??config.defaultMaxCopyLatencyMs),
  }]));
  // The engine lookup and websocket subscriptions use the same selection.
  // A brief in-memory transition intentionally fails closed on skipped events.
  config.walletMap.clear();
  coverage.setRegistry(selection.eligible||[],{complete:selection.registryComplete===true});
  coverage.setSelection([...next.keys()]);
  listener.updateWallets([...next.keys()]);
  for(const [k,v] of next)config.walletMap.set(k,v);
  lastRegistryState={source:registry?'supabase':'static',healthy:selection.healthy===true,
    lastError:selection.lastError??null,available:selection.counts?.total_available??selection.eligible?.length??0,
    selected:selection.selected.length,fetched:selection.totalFetched??config.wallets.length};
}
async function synchronize() {
  if(syncBusy || shuttingDown || config.mock || (lease&&!lease.valid()))return;
  syncBusy=true;
  try{
    if(registry)await registry.refresh(listener.capacity);
    if(shuttingDown||(lease&&!lease.valid()))return;
    const selection=currentSelection();
    // Unhealthy/stale registry => no subscriptions or PASS decisions.
    applySelection(selection);
  }catch(e){
    // Invalid state should not silently retain an old eligibility decision.
    applySelection({selected:[],eligible:[],healthy:false,registryComplete:false});
    lastRegistryState={source:registry?"supabase":"static",healthy:false,
      selected:0,lastError:String(e?.message||"REGISTRY_ERROR").slice(0,100)};
  }finally{syncBusy=false;}
}

let refreshInterval,healthInterval;
const health=await startObserverHealth({...deployment.health,snapshot:()=>({
  stopping:shuttingDown,mock:config.mock,remoteConfigured,
  registryHealthy:lastRegistryState?.healthy===true,connected:listener.stats.connected,
  watchedWallets:config.walletMap.size,remoteAcceptedWrites:sink.stats.remoteWritten,
  subscriptionsReady:listener.state?.().ready===true,
  allRegisteredSubscriptionsConfirmed:coverage?.snapshot().all_registered_subscriptions_confirmed===true,
  leaseRequired:Boolean(lease),leaseHeld:lease?.valid()??false,
  outboxReady:lease?Boolean(sink.ready&&!sink.fatal):true,
  remoteRetrying:sink.retryAttempt>0
})});
console.log(JSON.stringify({component:"pulse-observer-http",status:"HEALTH_LISTENING",port:health.port,
  mode:config.mock?"MOCK":"SHADOW_EVENTS_ONLY",real_orders_enabled:false}));
process.on("SIGTERM",()=>{shutdown("SIGTERM").then(()=>process.exit(0)).catch(()=>process.exit(1))});
process.on("SIGINT",()=>{shutdown("SIGINT").then(()=>process.exit(0)).catch(()=>process.exit(1))});
if(lease)lease.start();
else {
  if(!config.mock)await synchronize();
  if(!shuttingDown)listener.start();
}
if(!shuttingDown){
console.log("[pulse-observer] SHADOW event/signal collection started; no real trades"+
  (executor?"; DRY_RUN executor active (quote-only, nothing signed or sent)":""));
executor?.start();
refreshInterval=setInterval(synchronize,60000);
healthInterval=setInterval(()=>{
  console.log(JSON.stringify({
    component:"pulse-continuous-observer",
    mode:config.mock?"MOCK":"SHADOW_EVENTS_ONLY",
    feed:config.mock?"mock":"pumpdev",
    connected:listener.stats.connected,
    watched_wallets:config.walletMap.size,
    registry:lastRegistryState,
    subscriptions:config.mock?null:{capacity:listener.capacity,auth_state:listener.authState,
      auth_response:listener.authDiagnostic,
      credential_input:listener.credentialInputKind,
      requested:listener.wallets.size,confirmed:listener.subscribed.size,ready:listener.state().ready,
      pending:listener.pending?.method??null,error:listener.subscriptionError,
      upstream_connected:listener.stats.upstream_connected,acks:listener.stats.subscription_acks,
      partial_acks:listener.stats.partial_acks,unexpected_acks:listener.stats.unexpected_acks,
      ack_timeouts:listener.stats.ack_timeouts},
    coverage:coverage?.snapshot()??null,
    events:counters.events,
    pass:counters.pass,
    skip:counters.skip,
    raw_messages:listener.stats.messages,
    reconnects:listener.stats.reconnects,
    control_errors:listener.stats.control_errors,
    last_event_at:listener.stats.last_event_at??null,
    lease:lease?.snapshot()??null,
    recovery:lease?sink.snapshot():null,
    cold_queue:sink.queue.length,
    cold_written:sink.stats.written,
    cold_remote_written:sink.stats.remoteWritten,
    remote_write_scope:lease?"TRANSACTIONAL_ACK_WITH_INSERT_AND_DEDUPE_COUNTS":"ACCEPTED_ROW_SUBMISSIONS_NOT_CONFIRMED_INSERT_COUNT",
    cold_errors:sink.stats.errors,
    persistence:remoteConfigured?"LOCAL_AND_SUPABASE":"LOCAL_ONLY",
    dry_run:executor?.snapshot()??null,
    no_real_orders:true,
    ts:new Date().toISOString()
  }));
},config.healthIntervalMs);
}

async function shutdown(signal) {
  if(shuttingDown)return;
  shuttingDown=true;
  clearInterval(refreshInterval);clearInterval(healthInterval);
  listener.close({terminate:Boolean(lease)});
  console.log("[pulse-observer] shutdown "+signal);
  try{await executor?.close();}catch{}
  await health.close();
  if(lease){
    try{
      await ownershipWork;
      await sink.close();
      console.log(JSON.stringify({component:"pulse-observer-recovery",status:"DURABLE_SHUTDOWN",
        durable_pending:sink.pendingRecords,memory_pending:sink.memory.length,real_orders_enabled:false}));
    }finally{await lease.close();}
  }else await sink.close();
}

function recoveryFailure(){
  console.error('[pulse-observer] OBSERVER_RECOVERY_FAILED_CLOSED');
  void shutdown('RECOVERY_FAILURE').then(()=>process.exit(1)).catch(()=>process.exit(1));
}
function ownershipChanged(held){
  const generation=++ownershipGeneration;
  if(!held){
    sink.pause();listener.close({terminate:true});config.walletMap.clear();
    console.log(JSON.stringify({component:'pulse-observer-recovery',status:'LEASE_LOST_FEED_STOPPED',real_orders_enabled:false}));
    return;
  }
  listener.close({terminate:true});
  ownershipWork=ownershipWork.then(async()=>{
    if(shuttingDown||generation!==ownershipGeneration||!lease.valid())return;
    await sink.initialize();
    if(shuttingDown||generation!==ownershipGeneration||!lease.valid())return;
    listener=createListener();lastCapacity=listener.capacity;
    await synchronize();
    if(shuttingDown||generation!==ownershipGeneration||!lease.valid())return;
    sink.resume();listener.start();
    console.log(JSON.stringify({component:'pulse-observer-recovery',status:'LEASE_HELD_RECOVERY_READY',
      fencing_token:lease.token,replayed_records:sink.stats.replayedRecords,
      legacy_records:sink.stats.legacyRecords,real_orders_enabled:false}));
  }).catch(()=>{recoveryFailure();});
}

