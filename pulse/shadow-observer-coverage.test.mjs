import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {ObserverCoverage} from './src/observer-coverage.mjs';
import {PumpDevListener} from './src/pumpdev-listener.mjs';
import {PulseRegistrySync} from './src/registry-sync.mjs';
import {inspectObserverDeployment} from './src/observer-service.mjs';

const addresses=Array.from({length:7},(_,i)=>String.fromCharCode(65+i).repeat(40));
const [a,b,c,d,e,f]=addresses;
const rows=addresses.slice(0,6).map((address,i)=>({address,category:i===0?'B':'C',enabled:true}));
const secret='fixture-pumpdev-key-not-a-real-credential';
class Socket extends EventEmitter {
  static OPEN=1;
  static instances=[];
  constructor(url){super();this.url=url;this.readyState=0;this.sent=[];Socket.instances.push(this);}
  send(raw){this.sent.push(JSON.parse(raw));}
  open(){this.readyState=1;this.emit('open');}
  message(raw){this.emit('message',JSON.stringify(raw));}
  upstream(value=true){this.message({type:'connectionStatus',connected:value});}
  ack(keys=this.sent.at(-1).keys){const {method}=this.sent.at(-1);this.message({type:method==='subscribeAccountTrade'?'subscribed':'unsubscribed',method,keys});}
  ping(){this.emit('pong');}
  close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}
  terminate(){this.close();}
}
const make=(config={},options={})=>new PumpDevListener(config,()=>{},{Socket,...options});
const trade=wallet=>({traderPublicKey:wallet,mint:c,signature:'fixture-signature',txType:'buy',solAmount:1});

test('sending a subscription or receiving a trade never substitutes for the server key ACK',t=>{
  let trades=0;
  const l=new PumpDevListener({},()=>trades++,{Socket});t.after(()=>l.close());
  l.updateWallets([a,b]);l.start();const ws=Socket.instances.at(-1);ws.open();ws.upstream();
  ws.message(trade(a));assert.equal(trades,0);assert.equal(l.state().ready,false);assert.equal(l.subscribed.size,0);
  ws.ack();ws.message(trade(a));assert.equal(trades,1);assert.equal(l.state().ready,true);
});
test('rotation waits for the exact removal ACK and never holds a sixth subscription',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a,b,c,d,e]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();ws.ack();
  l.updateWallets([a,b,c,d,f]);assert.equal(ws.sent.length,2);assert.equal(l.subscribed.size,5);
  assert.deepEqual(ws.sent[1],{method:'unsubscribeAccountTrade',keys:[e]});
  ws.ack();assert.equal(l.subscribed.size,4);assert.deepEqual(ws.sent[2],{method:'subscribeAccountTrade',keys:[f]});
  ws.ack();assert.equal(l.subscribed.size,5);assert.equal(l.state().ready,true);
});
test('a partial subscribe ACK records only applied keys and does not automatically hammer rejected keys',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a,b,c]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();ws.ack([a]);
  assert.deepEqual([...l.subscribed],[a]);assert.equal(l.state().ready,false);
  assert.equal(l.subscriptionError,'SUBSCRIPTION_PARTIAL_ACK');assert.equal(l.stats.partial_acks,1);
  l.updateWallets([a,b,c]);assert.equal(ws.sent.length,1);
});
test('selection changes while an ACK is pending drain the old set before adding replacements',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a,b,c,d,e]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();l.updateWallets([a,b,c,d,f]);
  assert.equal(ws.sent.length,1);ws.ack();
  assert.deepEqual(ws.sent.at(-1),{method:'unsubscribeAccountTrade',keys:[e]});
  ws.ack();assert.deepEqual(ws.sent.at(-1),{method:'subscribeAccountTrade',keys:[f]});
  ws.ack();assert.deepEqual([...l.subscribed].sort(),[a,b,c,d,f].sort());assert.equal(l.state().ready,true);
});
test('a partial unsubscribe ACK cannot release slots for replacement keys',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a,b]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();ws.ack();
  l.updateWallets([c,d]);ws.ack([a]);assert.deepEqual([...l.subscribed],[b]);
  assert.equal(ws.sent.length,2);assert.equal(l.state().ready,false);
});
test('wrong method, wrong keys, duplicate keys and unsolicited ACKs never confirm a request',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();
  for(const raw of [
    {type:'subscribed',method:'subscribeTokenTrade',keys:[a]},
    {type:'subscribed',method:'subscribeAccountTrade',keys:[b]},
    {type:'subscribed',method:'subscribeAccountTrade',keys:[a,a]},
    {type:'unsubscribed',method:'subscribeAccountTrade',keys:[a]}
  ])ws.message(raw);
  assert.equal(l.subscribed.size,0);assert.equal(l.stats.unexpected_acks,4);
  ws.ack();ws.ack();assert.equal(l.stats.unexpected_acks,5);assert.equal(l.stats.subscription_acks,1);
});
test('missing ACK freezes further key operations even after selection changes',async t=>{
  const l=make({}, {ackTimeoutMs:15});t.after(()=>l.close());l.updateWallets([a]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();
  await new Promise(r=>setTimeout(r,30));
  assert.equal(l.subscriptionError,'SUBSCRIPTION_ACK_TIMEOUT');assert.equal(l.stats.ack_timeouts,1);
  assert.equal(ws.readyState,3,'the unknown server session must be closed before retry');
  l.updateWallets([b]);assert.equal(ws.sent.length,1,'unknown server state must not consume another slot');
  ws.ack();assert.equal(l.subscribed.size,0);assert.equal(l.state().ready,false);
});
test('reconnection requires new ACKs and frames from an old socket cannot revive coverage',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a]);l.start();
  const old=Socket.instances.at(-1);old.open();old.upstream();old.ack();old.close();
  assert.equal(l.subscribed.size,0);assert.equal(l.state().ready,false);
  l.connect();const ws=Socket.instances.at(-1);ws.open();ws.upstream();
  old.ack();assert.equal(l.subscribed.size,0);ws.ack();assert.equal(l.state().ready,true);
});
test('upstream health loss immediately invalidates ready despite an open socket and valid ACKs',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a]);l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.ack();assert.equal(l.state().ready,false);
  ws.upstream();assert.equal(l.state().ready,true);ws.upstream(false);
  assert.equal(l.stats.connected,true);assert.equal(l.state().ready,false);
});
test('a configured key authenticates in a control frame, waits for a positive tier ACK, then permits six wallets',t=>{
  const l=make({pumpDevApiKey:secret});t.after(()=>l.close());l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.upstream();
  assert.equal(ws.url,'wss://pumpdev.io/ws');assert.equal(ws.url.includes(secret),false);
  assert.deepEqual(ws.sent,[{method:'auth',key:secret}]);assert.equal(l.capacity,0);
  assert.throws(()=>l.updateWallets(addresses.slice(0,6)),RangeError);
  ws.message({type:'auth',status:'ok',tier:'free'});assert.equal(l.capacity,25);
  l.updateWallets(addresses.slice(0,6));ws.ack();assert.equal(l.subscribed.size,6);assert.equal(l.state().ready,true);
  assert.equal(JSON.stringify(l.state()).includes(secret),false);
});
test('unknown tier, rejected or missing authentication cannot raise the configured-key capacity',async t=>{
  for(const raw of [{type:'auth',status:'ok',tier:'unrecognised'},{type:'auth',status:'free',tier:'anonymous'},
    {type:'auth',status:'error',reason:secret}]) {
    const l=make({pumpDevApiKey:secret});t.after(()=>l.close());l.start();const ws=Socket.instances.at(-1);ws.open();
    ws.message(raw);assert.equal(l.capacity,0);assert.equal(l.authState,'AUTH_REJECTED');
    assert.equal(JSON.stringify(l.state()).includes(secret),false);
  }
  const l=make({pumpDevApiKey:secret},{ackTimeoutMs:15});t.after(()=>l.close());l.start();Socket.instances.at(-1).open();
  await new Promise(r=>setTimeout(r,30));assert.equal(l.capacity,0);assert.equal(l.authState,'AUTH_TIMEOUT');
});
test('anonymous sessions ignore auth frames, keep the five-wallet ceiling and never start a second connection',t=>{
  const l=make();t.after(()=>l.close());const before=Socket.instances.length;l.start();l.start();
  const ws=Socket.instances.at(-1);ws.open();ws.message({type:'auth',status:'ok',tier:'free'});
  assert.equal(l.capacity,5);assert.throws(()=>l.updateWallets(addresses.slice(0,6)),RangeError);
  assert.equal(Socket.instances.length,before+1);
});
test('auth diagnostics distinguish missing fields, tier spelling and known rejection without exposing arbitrary provider strings',t=>{
  const l=make({pumpDevApiKey:secret});t.after(()=>l.close());l.start();
  const ws=Socket.instances.at(-1);ws.open();
  ws.message({type:'auth',status:'ok',tier:'Free'});
  assert.deepEqual(l.state().authResponse,{status:'ok',tier:'free',tier_exact:false,reason:'MISSING'});
  assert.equal(l.capacity,0,'diagnostics cannot weaken the tier gate');
  ws.message({type:'auth',status:'error',reason:'connection_limit'});
  assert.deepEqual(l.state().authResponse,{status:'error',tier:'MISSING',tier_exact:false,reason:'connection_limit'});
  ws.message({type:'auth',status:secret,tier:secret,reason:secret,key:secret});
  assert.deepEqual(l.state().authResponse,{status:'UNRECOGNIZED',tier:'UNRECOGNIZED',tier_exact:false,reason:'UNRECOGNIZED'});
  assert.equal(JSON.stringify(l.state()).includes(secret),false);
  ws.close();assert.equal(l.state().authResponse,null);
});
test('tier loss blocks an authenticated session and each reconnect resends auth before subscribing',t=>{
  const l=make({pumpDevApiKey:secret});t.after(()=>l.close());l.start();const ws=Socket.instances.at(-1);
  ws.open();ws.upstream();ws.message({type:'auth',status:'ok',tier:'free'});
  l.updateWallets([a,b,c,d,e,f]);ws.ack();assert.equal(l.state().ready,true);
  ws.message({type:'auth',status:'free',reason:'revoked'});assert.equal(l.capacity,0);assert.equal(l.state().ready,false);
  ws.close();l.connect();const next=Socket.instances.at(-1);next.open();
  assert.deepEqual(next.sent,[{method:'auth',key:secret}]);assert.equal(l.capacity,0);
});
test('provider failures report fixed codes without copying identifiers from error text',t=>{
  const l=make();t.after(()=>l.close());l.updateWallets([a]);l.start();const ws=Socket.instances.at(-1);ws.open();
  ws.message({type:'error',code:'SUBSCRIPTION_LIMIT',message:secret,invalidKeys:[a]});
  assert.equal(l.subscriptionError,'PROVIDER_SUBSCRIPTION_LIMIT');assert.equal(JSON.stringify(l.state()).includes(secret),false);
});
test('coverage accounts for ACK delay, the sixth wallet blind interval and a complete rotation visit without claiming complete capture',()=>{
  let now=0;const cov=new ObserverCoverage({clock:()=>now});cov.setRegistry(rows,{complete:true});
  cov.setSelection([a,b,c,d,e]);cov.setFeed({connected:true,upstreamConnected:true,confirmed:[],capacity:5});
  now=100;cov.setFeed({connected:true,upstreamConnected:true,confirmed:[a,b,c,d,e],capacity:5});
  now=1000;let s=cov.snapshot();assert.equal(s.eligible,6);assert.equal(s.confirmed_now,5);
  assert.equal(s.eligible_wallet_ms,6000);assert.equal(s.confirmed_wallet_ms,4500);
  assert.equal(s.unselected_wallet_ms,1000);assert.equal(s.unconfirmed_wallet_ms,500);
  assert.equal(s.confirmed_time_percent,75);assert.equal(s.status,'PARTIAL_CAPACITY');
  cov.setSelection([a,b,c,d,f]);assert.equal(cov.snapshot().confirmed_now,4);
  now=1020;cov.setFeed({connected:true,upstreamConnected:true,confirmed:[a,b,c,d,f],capacity:5});
  s=cov.snapshot();assert.equal(s.acknowledged_once,6);assert.equal(s.confirmed_now,5);
  assert.equal(s.all_registered_subscriptions_confirmed,false);assert.equal(s.event_completeness_verified,false);
  assert.equal(s.missed_events,null);assert.equal(s.survives_restart,false);
});
test('all six ACKs can prove the subscription set while event completeness and missed events remain unknown',()=>{
  let now=0;const cov=new ObserverCoverage({clock:()=>now});cov.setRegistry(rows,{complete:true});cov.setSelection(rows.map(r=>r.address));
  cov.setFeed({connected:true,upstreamConnected:true,confirmed:rows.map(r=>r.address),capacity:25});
  now=1000;cov.recordEvent(a);const s=cov.snapshot();
  assert.equal(s.confirmed_now,6);assert.equal(s.confirmed_time_percent,100);assert.equal(s.wallets_with_events,1);
  assert.equal(s.all_registered_subscriptions_confirmed,true);assert.equal(s.event_completeness_verified,false);
  for(const address of addresses)assert.equal(JSON.stringify(s).includes(address),false);
});
test('upstream loss and disconnects stop accruing confirmed time and preserve an explicit uncovered interval',()=>{
  let now=0;const cov=new ObserverCoverage({clock:()=>now});cov.setRegistry([rows[0]],{complete:true});cov.setSelection([a]);
  cov.setFeed({connected:true,upstreamConnected:true,confirmed:[a],capacity:5});now=100;
  cov.setFeed({connected:true,upstreamConnected:false,confirmed:[a],capacity:5});now=500;
  cov.setFeed({connected:false,upstreamConnected:null,confirmed:[],capacity:5});now=1000;
  const s=cov.snapshot();assert.equal(s.confirmed_now,0);assert.equal(s.confirmed_wallet_ms,100);
  assert.equal(s.feed_unavailable_wallet_ms,900);assert.equal(s.longest_uncovered_interval_ms,900);
});
test('registry changes exclude disabled categories and removed wallets without leaking their identities',()=>{
  let now=0;const cov=new ObserverCoverage({clock:()=>now});cov.setRegistry(rows,{complete:true});now=100;
  cov.setRegistry([{...rows[0],enabled:false},{...rows[1],category:'A'},rows[2],rows[2]],{complete:true});
  const s=cov.snapshot();assert.equal(s.eligible,1);assert.equal(s.registry_revisions,2);
  assert.equal(s.by_category.B.eligible,0);assert.equal(s.by_category.C.eligible,1);
});
test('coverage cannot declare a complete registry when a read may be truncated and clocks never reduce accumulated time',()=>{
  let now=100;const cov=new ObserverCoverage({clock:()=>now});cov.setRegistry([rows[0]]);cov.setSelection([a]);
  cov.setFeed({connected:true,upstreamConnected:true,confirmed:[a],capacity:5});now=300;
  const first=cov.snapshot();now=50;const second=cov.snapshot();
  assert.equal(second.confirmed_wallet_ms,first.confirmed_wallet_ms);assert.equal(second.all_registered_subscriptions_confirmed,false);
  assert.equal(second.status,'REGISTRY_UNVERIFIED');
});
test('registry selects six only after verified capacity, rotates all C wallets under anonymous capacity and retains B priority',async()=>{
  let now=0;const sync=new PulseRegistrySync({url:'https://fixture.supabase.co',key:'fixture-backend',
    userId:'11111111-2222-4333-8444-555555555555',clock:()=>now,staleMs:1e9,
    request:async()=>({ok:true,json:async()=>rows})});
  const first=await sync.refresh();assert.equal(first.selected.length,5);assert.equal(first.eligible.length,6);
  assert.equal(sync.selection(0).selected.length,0);assert.equal(sync.selection(25).selected.length,6);
  const visited=new Set();for(let i=0;i<5;i++){now=i*120000;const s=sync.selection(5);
    assert.equal(s.selected.some(r=>r.address===a),true);s.selected.forEach(r=>visited.add(r.address));}
  assert.equal(visited.size,6);assert.equal(sync.selection().rotationMs,120000);
  assert.throws(()=>sync.selection(26),RangeError);
});
test('a registry response at the fetch limit cannot prove all registered subscriptions are covered',async()=>{
  const many=Array.from({length:200},(_,i)=>({...rows[0],address:'fixture-'+i}));
  const sync=new PulseRegistrySync({url:'https://fixture.supabase.co',key:'fixture-backend',
    userId:'11111111-2222-4333-8444-555555555555',request:async()=>({ok:true,json:async()=>many})});
  const s=await sync.refresh();assert.equal(s.eligible.length,200);assert.equal(s.registryComplete,false);
});
test('MOCK refuses a provider key and preflight never prints even malformed key input',()=>{
  const r=inspectObserverDeployment({PULSE_PUMPDEV_API_KEY:secret},{mock:true});
  assert.equal(r.ready_to_start,false);assert.ok(r.blockers.includes('MOCK_PROVIDER_KEY_PROHIBITED'));
  const bad=inspectObserverDeployment({PULSE_PUMPDEV_API_KEY:secret+'\n'});
  assert.ok(bad.blockers.includes('PUMPDEV_API_KEY_INVALID'));assert.equal(JSON.stringify(bad).includes(secret),false);
});
