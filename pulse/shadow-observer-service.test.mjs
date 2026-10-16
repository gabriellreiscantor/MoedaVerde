import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {inspectObserverDeployment,assessObserverService,startObserverHealth} from './src/observer-service.mjs';
const user='11111111-2222-4333-8444-555555555555',secret='fixture-secret-not-a-live-key';
const environment=()=>({PULSE_MODE:'shadow',PULSE_PROVIDER:'pumpdev',PULSE_CONTINUOUS_SHADOW_ENABLED:'true',
 PULSE_SUPABASE_URL:'https://fixture.supabase.co',PULSE_SUPABASE_BACKEND_KEY:secret,PULSE_USER_ID:user});
const ready=()=>({mock:false,stopping:false,remoteConfigured:true,registryHealthy:true,connected:true,
 watchedWallets:1,remoteAcceptedWrites:1,remoteRetrying:false,subscriptionsReady:true});
test('deployment check is redacted and validates shape without claiming authenticated credentials or durable uptime',()=>{
 const r=inspectObserverDeployment(environment());assert.equal(r.ready_to_start,true);
 assert.equal(r.remote_required,true);assert.equal(r.credentials_authenticated,false);
 assert.equal(r.durable_volume_verified,false);assert.equal(r.capture_24h_verified,false);
 const output=JSON.stringify(r);for(const x of [secret,user,'fixture.supabase.co'])assert.equal(output.includes(x),false);
});
test('production refuses empty or partial persistence and unsupported modes before opening the feed',()=>{
 for(const env of [{}, {...environment(),PULSE_SUPABASE_BACKEND_KEY:''}, {...environment(),PULSE_MODE:'live'},
  {...environment(),PULSE_PROVIDER:'pumpportal'},{...environment(),PULSE_CONTINUOUS_SHADOW_ENABLED:'false'},
  {...environment(),PULSE_USER_ID:'bad'}, {...environment(),PULSE_SUPABASE_URL:'https://user:password@fixture.supabase.co'}])
  assert.equal(inspectObserverDeployment(env).ready_to_start,false);
 const local={PULSE_MODE:'shadow',PULSE_PROVIDER:'pumpdev',PULSE_CONTINUOUS_SHADOW_ENABLED:'true',PULSE_REQUIRE_REMOTE_PERSISTENCE:'false'};
 assert.equal(inspectObserverDeployment(local).ready_to_start,true);
 assert.equal(inspectObserverDeployment({...local,PULSE_SUPABASE_URL:'https://fixture.supabase.co'}).ready_to_start,false);
});
test('mock never accepts cloud configuration, and port/host/timer parsing fails closed without echoing input',()=>{
 assert.equal(inspectObserverDeployment({}, {mock:true}).ready_to_start,true);
 assert.ok(inspectObserverDeployment(environment(),{mock:true}).blockers.includes('MOCK_CLOUD_WRITES_PROHIBITED'));
 for(const change of [{PORT:'invalid'},{PORT:'65536'},{PORT:'0'},{PULSE_HEALTH_HOST:secret},
  {PULSE_HEALTH_INTERVAL_MS:'0'},{PULSE_HEALTH_INTERVAL_MS:'100000'},{PULSE_REQUIRE_REMOTE_PERSISTENCE:'perhaps'}]){
  const r=inspectObserverDeployment({...environment(),...change});assert.equal(r.ready_to_start,false);
  assert.equal(JSON.stringify(r).includes(secret),false);
 }
 assert.equal(inspectObserverDeployment({PORT:'0'},{mock:true}).ready_to_start,true);
 const r=inspectObserverDeployment({...environment(),PORT:'1234',PULSE_HEALTH_PORT:'4321'});
 assert.equal(r.health.port,1234);
});
test('operational readiness is separate from liveness, mock, market coverage and actual trade authorization',()=>{
 const r=assessObserverService(ready());assert.equal(r.status,'READY');
 assert.equal(r.capture_24h_verified,false);assert.equal(r.subscription_acks_verified,true);assert.equal(r.real_orders_enabled,false);
 assert.equal(r.all_registered_subscriptions_confirmed,false);assert.equal(r.event_completeness_verified,false);
 for(const change of [{mock:true},{stopping:true},{remoteConfigured:false},{registryHealthy:false},
  {connected:false},{subscriptionsReady:false},{subscriptionsReady:undefined},{watchedWallets:0},{remoteAcceptedWrites:0},{remoteRetrying:true},{remoteRetrying:undefined}])
  assert.equal(assessObserverService({...ready(),...change}).status,'NOT_READY');
 assert.equal(assessObserverService().status,'NOT_READY');
});
test('HTTP exposes only fixed aggregate health, supports HEAD and preserves diagnostic readiness failures',async()=>{
 let state={...ready(),connected:false,apiKey:secret,userId:user,wallets:[secret]};
 const service=await startObserverHealth({host:'127.0.0.1',port:0,snapshot:()=>state});
 try{
  const url='http://127.0.0.1:'+service.port;
  const live=await fetch(url+'/health/live');assert.equal(live.status,200);
  assert.equal(live.headers.get('cache-control'),'no-store');
  const notReady=await fetch(url+'/health/ready');assert.equal(notReady.status,503);
  const body=await notReady.json();assert.ok(body.blockers.includes('FEED_NOT_CONNECTED'));
  assert.equal(JSON.stringify(body).includes(secret),false);assert.equal(JSON.stringify(body).includes(user),false);
  state=ready();assert.equal((await fetch(url+'/health/ready')).status,200);
  const head=await fetch(url+'/health/live',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
  assert.equal((await fetch(url+'/health/live',{method:'POST'})).status,405);
  assert.equal((await fetch(url+'/health/live?key='+secret)).status,404);
  state.stopping=true;assert.equal((await fetch(url+'/health/live')).status,503);
 }finally{await service.close();}
});
test('port conflicts and snapshot failures are sanitized and cannot leak environment or exceptions',async()=>{
 const first=await startObserverHealth({host:'127.0.0.1',port:0,snapshot:()=>{throw Error(secret);}});
 try{
  await assert.rejects(startObserverHealth({host:'127.0.0.1',port:first.port,snapshot:ready}),/OBSERVER_HEALTH_LISTEN_FAILED/);
  const r=await fetch('http://127.0.0.1:'+first.port+'/health/ready');assert.equal(r.status,503);
  const body=await r.text();assert.equal(body.includes(secret),false);assert.match(body,/HEALTH_SNAPSHOT_UNAVAILABLE/);
 }finally{await first.close();}
});
test('CLI preflight with missing environment refuses startup without connecting, writing or printing credentials',()=>{
 const entry=new URL('./src/observer.mjs',import.meta.url);
 const result=spawnSync(process.execPath,[entry.pathname,'--check'],{env:{},encoding:'utf8',timeout:5000});
 assert.equal(result.status,1);const r=JSON.parse(result.stdout);assert.equal(r.ready_to_start,false);
 assert.equal(result.stdout.includes('HEALTH_LISTENING'),false);
 const check=spawnSync(process.execPath,[entry.pathname,'--check'],{env:environment(),encoding:'utf8',timeout:5000});
 assert.equal(check.status,0);assert.equal(check.stdout.includes(secret),false);assert.equal(check.stdout.includes(user),false);
 const blocked=spawnSync(process.execPath,[entry.pathname,'--mock'],{env:environment(),encoding:'utf8',timeout:5000});
 assert.equal(blocked.status,1);assert.match(blocked.stderr,/MOCK_CLOUD_WRITES_PROHIBITED/);assert.equal(blocked.stderr.includes(secret),false);
});
test('real process smoke stays offline in mock, writes only tagged local fixtures and exits cleanly on SIGTERM',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pulse-observer-service-')),file=join(dir,'events.jsonl');
 const entry=new URL('./src/observer.mjs',import.meta.url);
 const child=spawn(process.execPath,[entry.pathname,'--mock'],{env:{PULSE_PROVIDER:'pumpdev',PULSE_MODE:'shadow',
  PORT:'0',PULSE_HEALTH_HOST:'127.0.0.1',PULSE_HEALTH_INTERVAL_MS:'1000',PULSE_EVENT_LOG:file,
  PULSE_WALLETS_JSON:JSON.stringify([{address:'AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV',category:'B',enabled:true}])},stdio:['ignore','pipe','pipe']});
 let output='',error='',port;
 child.stdout.on('data',b=>{output+=b;for(const line of output.split('\n'))try{const row=JSON.parse(line);if(row.status==='HEALTH_LISTENING')port=row.port;}catch{}});
 child.stderr.on('data',b=>error+=b);
 const exited=once(child,'exit');let timeout;
 try{
  const until=Date.now()+5000;
  while(!port&&Date.now()<until&&child.exitCode===null)await new Promise(r=>setTimeout(r,20));
  assert.ok(port,'health listener failed: '+error);
  const live=await fetch('http://127.0.0.1:'+port+'/health/live');assert.equal(live.status,200);assert.equal((await live.json()).mode,'MOCK');
  const r=await fetch('http://127.0.0.1:'+port+'/health/ready');assert.equal(r.status,503);assert.ok((await r.json()).blockers.includes('MOCK_NOT_CAPTURE_EVIDENCE'));
  let records=[];
  while(Date.now()<until){
   const text=await readFile(file,'utf8');records=text.trim().split('\n').filter(Boolean).map(JSON.parse);
   if(records.some(x=>x.kind==='event'))break;await new Promise(r=>setTimeout(r,30));
  }
  assert.ok(records.some(x=>x.kind==='event'));assert.ok(records.every(x=>x.mode==='MOCK'));
  child.kill('SIGTERM');
  const result=await Promise.race([exited,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('shutdown timed out')),6000);})]);
  assert.equal(result[0],0);assert.match(output,/shutdown SIGTERM/);
 }finally{clearTimeout(timeout);if(child.exitCode===null){child.kill('SIGKILL');await exited;}await rm(dir,{recursive:true,force:true});}
});
