import {createServer} from 'node:http';
import {mkdir,open} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {parsePumpDevCredential} from './pumpdev-credential.mjs';
import {parseExecutorConfig} from './executor/dry-run-config.mjs';

// Inspect supplied environment only; never return its credential values.
// A successful check proves configuration shape, not authentication or uptime.
export function inspectObserverDeployment(env={}, {mock=false}={}){
 const blockers=[];
 const mode=String(env.PULSE_MODE||'shadow').toLowerCase();
 const provider=String(env.PULSE_PROVIDER||'pumpportal').toLowerCase();
 if(mode!=='shadow')blockers.push('SHADOW_MODE_REQUIRED');
 if(!mock&&provider!=='pumpdev')blockers.push('PUMPDEV_OBSERVER_PROVIDER_REQUIRED');
 if(!mock&&env.PULSE_CONTINUOUS_SHADOW_ENABLED!=='true')blockers.push('SHADOW_OBSERVER_ENABLE_FLAG_REQUIRED');
 const remoteNames=['PULSE_SUPABASE_URL','PULSE_SUPABASE_BACKEND_KEY','PULSE_USER_ID'];
 const present=remoteNames.map(k=>typeof env[k]==='string'&&env[k].trim().length>0);
 const remoteComplete=present.every(Boolean),remotePartial=present.some(Boolean)&&!remoteComplete;
 const remoteRequired=env.PULSE_REQUIRE_REMOTE_PERSISTENCE!=='false';
 if(env.PULSE_REQUIRE_REMOTE_PERSISTENCE!==undefined&&!['true','false'].includes(env.PULSE_REQUIRE_REMOTE_PERSISTENCE))
  blockers.push('REMOTE_PERSISTENCE_FLAG_INVALID');
 if(mock&&present.some(Boolean))blockers.push('MOCK_CLOUD_WRITES_PROHIBITED');
 if(mock&&env.PULSE_PUMPDEV_API_KEY)blockers.push('MOCK_PROVIDER_KEY_PROHIBITED');
 const pumpDevCredential=parsePumpDevCredential(env.PULSE_PUMPDEV_API_KEY??'');
 if(pumpDevCredential.error)blockers.push(pumpDevCredential.error);
 if(!mock&&(remotePartial||remoteRequired&&!remoteComplete))blockers.push('REMOTE_PERSISTENCE_CONFIGURATION_REQUIRED');
 if(remoteComplete){
  let validUrl=false;
  try{const u=new URL(env.PULSE_SUPABASE_URL);validUrl=u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['','/'].includes(u.pathname);}catch{}
  if(!validUrl)blockers.push('SUPABASE_BASE_URL_INVALID');
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.PULSE_USER_ID))blockers.push('OBSERVER_USER_ID_INVALID');
 }
 const rawPort=String(env.PORT??env.PULSE_HEALTH_PORT??'8080');
 const port=/^\d{1,5}$/.test(rawPort)?Number(rawPort):NaN;
 const portValid=Number.isInteger(port)&&port>=(mock?0:1)&&port<=65535;
 if(!portValid)blockers.push('OBSERVER_HEALTH_PORT_INVALID');
 const host=env.PULSE_HEALTH_HOST??'0.0.0.0';
 const hostValid=['0.0.0.0','127.0.0.1','::','::1'].includes(host);
 if(!hostValid)blockers.push('OBSERVER_HEALTH_HOST_INVALID');
 const executor=parseExecutorConfig(env,{mock,eventLogPath:env.PULSE_EVENT_LOG});
 blockers.push(...executor.errors);
 const interval=Number(env.PULSE_HEALTH_INTERVAL_MS??10000);
 if(!Number.isInteger(interval)||interval<1000||interval>60000)blockers.push('OBSERVER_HEALTH_INTERVAL_INVALID');
 return {version:'PULSE_OBSERVER_DEPLOYMENT_V1',ready_to_start:blockers.length===0,
  mode:mock?'MOCK':'SHADOW_EVENTS_ONLY',provider:mock?'mock':provider==='pumpdev'?'pumpdev':'unsupported',
  persistence:remoteComplete?'LOCAL_AND_SUPABASE':'LOCAL_ONLY',remote_required:!mock&&remoteRequired,
  remote_environment_complete:remoteComplete,health:{host:hostValid?host:null,port:portValid?port:null},
  blockers,pumpdev_credential_input:pumpDevCredential.inputKind,
  credentials_authenticated:false,durable_volume_verified:false,capture_24h_verified:false,
  executor_mode:executor.mode==='dry_run'?'DRY_RUN_QUOTE_ONLY':'OFF',
  real_orders_enabled:false};
}

export async function prepareObserverStorage(eventLogPath){
 try{
  const path=resolve(eventLogPath);
  await mkdir(dirname(path),{recursive:true});
  const handle=await open(path,'a',0o600);
  await handle.close();
 }catch{throw new Error('OBSERVER_EVENT_LOG_NOT_WRITABLE');}
}

// Readiness covers prerequisites of this ONE process only. It is never proof
// of subscription ACKs, complete market coverage, restart replay or 24h uptime.
export function assessObserverService(snapshot={}){
 const blockers=[];
 if(snapshot.stopping===true)blockers.push('STOPPING');
 if(snapshot.mock===true)blockers.push('MOCK_NOT_CAPTURE_EVIDENCE');
 if(snapshot.remoteConfigured!==true)blockers.push('REMOTE_PERSISTENCE_NOT_CONFIGURED');
 if(snapshot.leaseRequired===true&&snapshot.leaseHeld!==true)blockers.push('OBSERVER_LEASE_NOT_HELD');
 if(snapshot.outboxReady===false)blockers.push('DURABLE_OUTBOX_NOT_READY');
 if(snapshot.registryHealthy!==true)blockers.push('WALLET_REGISTRY_NOT_HEALTHY');
 if(snapshot.connected!==true)blockers.push('FEED_NOT_CONNECTED');
 if(snapshot.subscriptionsReady!==true)blockers.push('SUBSCRIPTION_ACKS_NOT_VERIFIED');
 if(!Number.isInteger(snapshot.watchedWallets)||snapshot.watchedWallets<1)blockers.push('NO_WATCHED_WALLETS');
 if(!Number.isSafeInteger(snapshot.remoteAcceptedWrites)||snapshot.remoteAcceptedWrites<1)blockers.push('AWAITING_FIRST_REMOTE_ACCEPTED_WRITE');
 if(snapshot.remoteRetrying!==false)blockers.push('REMOTE_WRITE_NOT_HEALTHY');
 return {version:'PULSE_OBSERVER_HEALTH_V1',status:blockers.length?'NOT_READY':'READY',
  mode:snapshot.mock===true?'MOCK':'SHADOW_EVENTS_ONLY',
  scope:'PROCESS_PREREQUISITES_ONLY_NOT_CONTINUOUS_COVERAGE',blockers,
  capture_24h_verified:false,subscription_acks_verified:snapshot.subscriptionsReady===true,
  all_registered_subscriptions_confirmed:snapshot.allRegisteredSubscriptionsConfirmed===true,
  event_completeness_verified:false,real_orders_enabled:false};
}

export async function startObserverHealth({host='0.0.0.0',port=8080,snapshot}={}){
 if(typeof snapshot!=='function')throw new Error('OBSERVER_HEALTH_SNAPSHOT_REQUIRED');
 const server=createServer({maxHeaderSize:2048},(req,res)=>{
  const send=(status,body)=>{
   const json=JSON.stringify(body);
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Content-Length':Buffer.byteLength(json)});
   res.end(req.method==='HEAD'?undefined:json);
  };
  if(!['GET','HEAD'].includes(req.method))return send(405,{status:'METHOD_NOT_ALLOWED'});
  if(!['/health/live','/health/ready'].includes(req.url))return send(404,{status:'NOT_FOUND'});
  try{
   const state=snapshot();
   if(req.url==='/health/live')return send(state.stopping===true?503:200,{
    version:'PULSE_OBSERVER_HEALTH_V1',status:state.stopping===true?'STOPPING':'LIVE',
    mode:state.mock===true?'MOCK':'SHADOW_EVENTS_ONLY',capture_24h_verified:false,real_orders_enabled:false});
   const health=assessObserverService(state);
   send(health.status==='READY'?200:503,health);
  }catch{send(503,{status:'HEALTH_SNAPSHOT_UNAVAILABLE',real_orders_enabled:false});}
 });
 server.requestTimeout=2000;server.headersTimeout=3000;server.keepAliveTimeout=1000;server.maxHeadersCount=16;server.maxConnections=32;
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>{server.removeListener('error',reject);resolve();});});}
 catch{throw new Error('OBSERVER_HEALTH_LISTEN_FAILED');}
 // A runtime server error must not expose request headers or configuration.
 server.on('error',()=>console.error('[pulse-observer] OBSERVER_HEALTH_SERVER_ERROR'));
 return {port:server.address().port,close:()=>new Promise((resolve)=>{server.close(()=>resolve());server.closeAllConnections?.();})};
}
