import test from 'node:test';
import assert from 'node:assert/strict';
import {PulseRegistrySync} from './src/registry-sync.mjs';
import {AsyncColdSink} from './src/sink.mjs';

const user='11111111-2222-4333-8444-555555555555';
const fixtures=[
 {kind:'event',event:{provider:'pumpdev',signature:'fixture',wallet:'fixture-wallet',mint:'fixture-mint',
  side:'buy',solAmount:1,tokenAmount:1,pool:'fixture',sourceEventTsMs:null,receivedTsMs:1000,sourceToReceivedMs:null,raw:{}}},
 {kind:'signal',signature:'fixture',wallet:'fixture-wallet',mint:'fixture-mint',decision:{decision:'SKIP',
  reason:'FIXTURE',walletCategory:'C',receivedToDecisionMs:1,engineOnlyMs:0.1,decisionTsMs:1000,maxCopyLatencyMs:1500}}
];

for(const [label,key,expectedBearer] of [
 ['secret API key','sb_secret_fixture_never_a_live_key',undefined],
 ['legacy backend key','fixture-legacy-backend-key','Bearer fixture-legacy-backend-key']
])test(`${label} authenticates registry reads and both sink writes with the supported header contract`,async()=>{
 const calls=[];
 const request=async(url,options)=>{calls.push({url,options});return {ok:true,status:200,json:async()=>[]};};
 const registry=new PulseRegistrySync({url:'https://fixture.supabase.co',key,userId:user,request});
 assert.equal((await registry.refresh()).healthy,true);
 const saved=globalThis.fetch;
 try{
  globalThis.fetch=request;
  const sink=new AsyncColdSink({eventLogPath:'unused-fixture-log',supabaseUrl:'https://fixture.supabase.co',
   supabaseBackendKey:key,userId:user,mode:'shadow'});
  await sink.flushSupabase(fixtures);
  assert.equal(sink.stats.remoteWritten,2);
 }finally{globalThis.fetch=saved;}
 assert.equal(calls.length,3);
 assert.match(calls[0].url,/\/rest\/v1\/pulse_wallets\?/);
 assert.match(calls[1].url,/\/rest\/v1\/pulse_events\?on_conflict=user_id,provider,signature$/);
 assert.match(calls[2].url,/\/rest\/v1\/pulse_signals\?on_conflict=user_id,signature$/);
 for(const {options} of calls){
  assert.equal(options.headers.apikey,key);
  assert.equal(options.headers.Authorization,expectedBearer);
 }
});

test('a publishable key fails closed before any registry or sink request and errors contain no credential',async()=>{
 const key='sb_publishable_fixture_never_a_live_key';let calls=0;
 const request=async()=>{calls++;throw Error('Unexpected network attempt');};
 const registry=new PulseRegistrySync({url:'https://fixture.supabase.co',key,userId:user,request});
 const result=await registry.refresh();assert.equal(result.healthy,false);assert.equal(result.selected.length,0);
 assert.equal(result.lastError,'SUPABASE_BACKEND_KEY_MUST_BE_PRIVATE');assert.equal(result.lastError.includes(key),false);
 const saved=globalThis.fetch;
 try{
  globalThis.fetch=request;
  const sink=new AsyncColdSink({eventLogPath:'unused-fixture-log',supabaseUrl:'https://fixture.supabase.co',
   supabaseBackendKey:key,userId:user,mode:'shadow'});
  await assert.rejects(sink.flushSupabase(fixtures),{message:'SUPABASE_BACKEND_KEY_MUST_BE_PRIVATE'});
 }finally{globalThis.fetch=saved;}
 assert.equal(calls,0);
});
