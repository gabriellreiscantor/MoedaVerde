import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {ObserverOutbox} from './src/observer-outbox.mjs';
import {ObserverLease} from './src/observer-lease.mjs';
import {observerRpc} from './src/observer-rpc.mjs';
import {assessObserverService} from './src/observer-service.mjs';

const user='11111111-2222-4333-8444-555555555555';
const config=dir=>({eventLogPath:join(dir,'events.jsonl'),supabaseUrl:'https://fixture.supabase.co',
  supabaseBackendKey:'sb_secret_OFFLINE_FIXTURE_NEVER_A_LIVE_KEY',userId:user,mode:'shadow'});
const records=(signature='fixture-1')=>[
  {kind:'event',mode:'SHADOW_EVENTS_ONLY',event:{provider:'pumpdev',signature,wallet:'fixture-wallet',
    mint:'fixture-mint',side:'BUY',solAmount:1,tokenAmount:2,receivedTsMs:1000,sourceEventTsMs:null,
    sourceToReceivedMs:null,pool:null,raw:{offline_fixture:true}}},
  {kind:'signal',mode:'SHADOW_EVENTS_ONLY',signature,wallet:'fixture-wallet',mint:'fixture-mint',decision:{
    decision:'SKIP',reason:'WALLET_OBSERVE_ONLY',walletCategory:'C',receivedToDecisionMs:1,
    engineOnlyMs:.1,decisionTsMs:1000,maxCopyLatencyMs:1500}}
];
function lease(){return {valid:()=>true,credentials:()=>({p_user_id:user,p_holder_id:user,p_fencing_token:'1'}),invalidate(){this.valid=()=>false;}};}
const ack=p=>({accepted:true,batch_id:p.p_batch_id,records:p.p_events.length+p.p_signals.length,
  inserted_events:p.p_events.length,inserted_signals:p.p_signals.length});
const spin=async fn=>{const end=Date.now()+4000;while(!fn()&&Date.now()<end)await new Promise(r=>setTimeout(r,5));assert.ok(fn());};
async function temp(fn){const dir=await mkdtemp(join(tmpdir(),'pulse-outbox-'));try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}}

test('database outage cannot block fsync of later batches; restart replays each durable record',()=>temp(async dir=>{
  const c=config(dir);let calls=0;
  const first=new ObserverOutbox(c,{lease:lease(),rpc:async()=>{calls++;throw Error('unavailable');}});
  await first.initialize();first.resume();first.enqueueRecords(records('a'));await first.spool();
  await spin(()=>calls===1);
  first.enqueueRecords(records('b'));await first.spool();
  assert.equal(first.pendingRecords,4);assert.equal(first.memory.length,0);await first.close();
  const delivered=[];const second=new ObserverOutbox(c,{lease:lease(),rpc:async(_,name,p)=>{
    assert.equal(name,'pulse_observer_commit_v1');delivered.push(p);return ack(p);
  }});
  await second.initialize();assert.equal(second.stats.replayedRecords,4);
  second.resume();await spin(()=>second.pendingRecords===0);await second.close();
  assert.equal(delivered.flatMap(p=>p.p_events).length,2);assert.equal(delivered.flatMap(p=>p.p_signals).length,2);
  assert.equal(second.stats.insertedEvents,2);assert.equal(second.stats.insertedSignals,2);
}));

test('commit followed by a lost ACK reuses the same batch id and preserves the original C decision',()=>temp(async dir=>{
  const c=config(dir),remote=new Map();let firstRequest=true;
  const rpc=async(_,name,p)=>{
    if(remote.has(p.p_batch_id))return {...ack(p),inserted_events:0,inserted_signals:0,replayed_batch:true};
    remote.set(p.p_batch_id,p);
    if(firstRequest){firstRequest=false;throw Error('response lost after commit');}
    return ack(p);
  };
  const first=new ObserverOutbox(c,{lease:lease(),rpc});await first.initialize();
  first.enqueueRecords(records());await first.spool();first.resume();await spin(()=>first.retryAttempt===1);await first.close();
  const second=new ObserverOutbox(c,{lease:lease(),rpc});await second.initialize();second.resume();
  await spin(()=>second.pendingRecords===0);await second.close();
  assert.equal(remote.size,1);assert.equal(second.stats.deduplicatedRecords,2);
  assert.equal([...remote.values()][0].p_signals[0].skip_reason,'WALLET_OBSERVE_ONLY');
}));

test('the frozen legacy log imports once and is retained unchanged; an interrupted import is idempotent',()=>temp(async dir=>{
  const c=config(dir),text=records().map(JSON.stringify).join('\n')+'\n';await writeFile(c.eventLogPath,text);
  const first=new ObserverOutbox(c,{lease:lease()});await first.initialize();assert.equal(first.pendingRecords,2);
  const id=first.files[0].id;await first.close();
  await rm(join(first.dir,'manifest.json'));
  const second=new ObserverOutbox(c,{lease:lease(),rpc:async(_,n,p)=>ack(p)});await second.initialize();
  assert.equal(second.files.length,1);assert.equal(second.files[0].id,id);assert.equal(second.pendingRecords,2);
  second.resume();await spin(()=>second.pendingRecords===0);await second.close();
  const third=new ObserverOutbox(c,{lease:lease()});await third.initialize();
  assert.equal(third.pendingRecords,0);assert.equal(third.stats.legacyRecords,2);await third.close();
  assert.equal(await readFile(c.eventLogPath,'utf8'),text);
}));

test('incomplete ACKs and identity conflicts retain the durable copy and never claim success',()=>temp(async dir=>{
  for(const [name,rpc] of [['invalid',async()=>({accepted:true})],['collision',async()=>{throw Error('OBSERVER_IDENTITY_CONFLICT');}]]){
    const c={...config(dir),eventLogPath:join(dir,name+'.jsonl')};
    const sink=new ObserverOutbox(c,{lease:lease(),rpc});await sink.initialize();sink.enqueueRecords(records());await sink.spool();
    sink.resume();await spin(()=>sink.retryAttempt===1);assert.equal(sink.pendingRecords,2);
    assert.equal(sink.stats.remoteWritten,0);
    if(name==='collision'){assert.equal(sink.fatal,'OBSERVER_IDENTITY_CONFLICT');await assert.rejects(sink.close());}
    else await sink.close();
    assert.equal((await readdir(sink.dir)).filter(n=>n.startsWith('batch-')).length,1);
  }
}));

test('replay refuses another owner, corrupted data, changed legacy logs, and MOCK records',()=>temp(async dir=>{
  const c=config(dir);const first=new ObserverOutbox(c,{lease:lease()});await first.initialize();
  assert.throws(()=>first.enqueueRecords(records().map(r=>({...r,mode:'MOCK'}))),/INVALID/);
  first.enqueueRecords(records());await first.spool();await first.close();
  await assert.rejects(new ObserverOutbox({...c,userId:'22222222-2222-4333-8444-555555555555'},{lease:lease()}).initialize(),/SCOPE/);
  const name=first.files[0].name,path=join(first.dir,name),obj=JSON.parse(await readFile(path,'utf8'));
  obj.records[0].event.side='SELL';await writeFile(path,JSON.stringify(obj));
  await assert.rejects(new ObserverOutbox(c,{lease:lease()}).initialize(),/CHECKSUM/);
  await rm(path);await writeFile(c.eventLogPath,'changed');
  await assert.rejects(new ObserverOutbox(c,{lease:lease()}).initialize(),/LEGACY_LOG_CHANGED/);
}));

test('a complete temp file recovers after rename interruption; a partial temp fails closed',()=>temp(async dir=>{
  const c=config(dir),first=new ObserverOutbox(c,{lease:lease()});await first.initialize();
  first.enqueueRecords(records());await first.spool();await first.close();const path=join(first.dir,first.files[0].name);
  await rename(path,path+'.tmp');
  const second=new ObserverOutbox(c,{lease:lease()});await second.initialize();assert.equal(second.pendingRecords,2);await second.close();
  await rename(path,path+'.tmp');await writeFile(path+'.tmp','{"partial":');
  await assert.rejects(new ObserverOutbox(c,{lease:lease()}).initialize(),/CORRUPT/);
}));

test('queue bounds stop intake; a missing lease prevents every remote attempt',()=>temp(async dir=>{
  const c=config(dir);let failed,calls=0;const owner=lease();owner.valid=()=>false;
  const sink=new ObserverOutbox(c,{lease:owner,maxMemory:100,onFatal:code=>failed=code,rpc:async()=>{calls++;}});
  await sink.initialize();assert.equal(sink.enqueueRecords(records()),false);
  assert.equal(failed,'OUTBOX_CAPACITY_REACHED');assert.equal(sink.memory.length,0);await assert.rejects(sink.close());
  const next=new ObserverOutbox({...c,eventLogPath:join(dir,'next.jsonl')},{lease:owner,rpc:async()=>{calls++;}});
  await next.initialize();next.enqueueRecords(records());await next.spool();next.resume();await next.flush();
  assert.equal(calls,0);assert.equal(next.pendingRecords,2);await next.close();
}));

test('SIGKILL after fsync leaves replayable records on disk without any network',()=>temp(async dir=>{
  const module=new URL('./src/observer-outbox.mjs',import.meta.url).href;
  const script=`import {ObserverOutbox} from ${JSON.stringify(module)};
    const sink=new ObserverOutbox(${JSON.stringify(config(dir))},{lease:{valid:()=>false}});
    await sink.initialize();sink.enqueueRecords(${JSON.stringify(records())});await sink.spool();
    console.log('FSYNC_COMPLETE');setInterval(()=>{},1000);`;
  const child=spawn(process.execPath,['--input-type=module','-e',script],{env:{},stdio:['ignore','pipe','pipe']});
  const exited=once(child,'exit');let output='';child.stdout.on('data',b=>output+=b);
  try{await spin(()=>output.includes('FSYNC_COMPLETE'));child.kill('SIGKILL');
    const result=await exited;assert.equal(result[1],'SIGKILL');
  }finally{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}}
  const restored=new ObserverOutbox(config(dir),{lease:lease(),rpc:async(_,n,p)=>ack(p)});
  await restored.initialize();assert.equal(restored.stats.replayedRecords,2);restored.resume();
  await spin(()=>restored.pendingRecords===0);await restored.close();
}));

test('lease denial opens no ownership; renewal failure stops ownership immediately and reacquires safely',async()=>{
  let now=0,reply={held:false};const changes=[];
  const l=new ObserverLease(config('/unused'),{now:()=>now,onChange:v=>changes.push(v),
    rpc:async()=>{if(reply instanceof Error)throw reply;return reply;}});
  await l.tick();assert.equal(l.valid(),false);assert.deepEqual(changes,[]);
  reply={held:true,fencing_token:'1',ttl_ms:45000};await l.tick();assert.equal(l.valid(),true);
  now=10000;reply=Error('private error never logged');await l.tick();assert.equal(l.valid(),false);
  assert.deepEqual(changes,[true,false]);assert.throws(()=>l.credentials(),/NOT_HELD/);
  reply={held:true,fencing_token:'2',ttl_ms:45000};await l.tick();assert.equal(l.valid(),true);
  assert.equal(l.credentials().p_fencing_token,'2');assert.deepEqual(changes,[true,false,true]);await l.close();
});

test('restart preserves batch order without depending on the system wall clock',()=>temp(async dir=>{
  const c=config(dir),first=new ObserverOutbox(c,{lease:lease()});await first.initialize();
  first.enqueueRecords(records('first'));await first.spool();
  first.enqueueRecords(records('second'));await first.spool();await first.close();
  const order=[];const restored=new ObserverOutbox(c,{lease:lease(),rpc:async(_,n,p)=>{
    order.push(p.p_events[0].signature);return ack(p);
  }});
  await restored.initialize();restored.enqueueRecords(records('third'));await restored.spool();restored.resume();
  await spin(()=>restored.pendingRecords===0);await restored.close();assert.deepEqual(order,['first','second','third']);
}));

test('slow or malformed grants never extend the local monotonic lease deadline',async()=>{
  for(const response of [{held:true,fencing_token:'0',ttl_ms:45000},{held:true,fencing_token:'1',ttl_ms:60000},
    {held:true,fencing_token:'1',ttl_ms:45000}]){
    let now=0;const l=new ObserverLease(config('/unused'),{now:()=>now,rpc:async()=>{now=41000;return response;}});
    await l.tick();assert.equal(l.valid(),false);await l.close();
  }
});

test('RPC errors are allowlisted and backend credentials are never copied to diagnostics',async()=>{
  const c=config('/unused'),secret=c.supabaseBackendKey;
  await assert.rejects(observerRpc(c,'pulse_observer_lease_v1',{}, {request:async()=>{throw Error(secret);}}),
    {message:'OBSERVER_RPC_UNAVAILABLE'});
  await assert.rejects(observerRpc(c,'pulse_observer_lease_v1',{}, {request:async()=>({ok:false,status:409,json:async()=>({message:secret})})}),
    {message:'OBSERVER_RPC_HTTP_409'});
  await assert.rejects(observerRpc(c,'pulse_observer_lease_v1',{}, {request:async()=>({ok:false,status:400,json:async()=>({message:'OBSERVER_LEASE_NOT_HELD'})})}),
    {message:'OBSERVER_LEASE_NOT_HELD'});
  const health=assessObserverService({remoteConfigured:true,leaseRequired:true,leaseHeld:false,outboxReady:false});
  assert.ok(health.blockers.includes('OBSERVER_LEASE_NOT_HELD'));assert.ok(health.blockers.includes('DURABLE_OUTBOX_NOT_READY'));
  assert.equal(JSON.stringify(health).includes(secret),false);
});
