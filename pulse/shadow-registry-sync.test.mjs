import test from "node:test";
import assert from "node:assert/strict";
import { PulseRegistrySync } from "./src/registry-sync.mjs";

const uid="11111111-2222-4333-8444-555555555555";
const url="https://example.supabase.co";
const token="server-test-only";
const wallets=[
 {address:"A".repeat(40),category:"B",enabled:true,max_copy_latency_ms:1500},
 ...Array.from({length:6},(_,i)=>({address:String.fromCharCode(66+i).repeat(40),category:"C",enabled:true}))
];

test("authenticates scoped PostgREST registry requests using server settings",async()=>{
 let captured=null,now=10_000_000;
 const sync=new PulseRegistrySync({url,key:token,userId:uid,clock:()=>now,
   request:async(url,options)=>{captured={url,options};return {ok:true,json:async()=>wallets};}});
 const result=await sync.refresh();
 assert.ok(captured.url.includes("user_id=eq."+uid));
 assert.ok(captured.url.includes("enabled=eq.true"));
 assert.equal(captured.options.headers.apikey,token);
 assert.equal(result.selected.length,5);
 assert.ok(result.selected.some(x=>x.category==="B"));
 assert.equal(result.healthy,true);
 assert.equal(result.counts.total_available,7);
});

test("temporary backend errors use cached eligible registry, then fail closed",async()=>{
 let now=1_000_000,shouldFail=false;
 const sync=new PulseRegistrySync({url,key:token,userId:uid,clock:()=>now,
   request:async()=>shouldFail ? {ok:false,status:503} : {ok:true,json:async()=>wallets}});
 await sync.refresh();
 shouldFail=true;now+=60_000;
 let result=await sync.refresh();
 assert.equal(result.healthy,true);
 assert.equal(result.selected.length,5);
 assert.equal(result.fetchErrors,1);
 now+=200_000;
 result=sync.selection();
 assert.equal(result.healthy,false);
 assert.deepEqual(result.selected,[]);
});

test("no cached successful registry result is fail-closed",async()=>{
 const sync=new PulseRegistrySync({url,key:token,userId:uid,
   request:async()=>{throw new Error("backend offline");}});
 const state=await sync.refresh();
 assert.equal(state.healthy,false);
 assert.equal(state.selected.length,0);
 assert.equal(state.fetchErrors,1);
});

test("zero enabled rows remove monitored wallets",async()=>{
 const sync=new PulseRegistrySync({url,key:token,userId:uid,
   request:async()=>({ok:true,json:async()=>[]})});
 const state=await sync.refresh();
 assert.equal(state.healthy,true);
 assert.equal(state.selected.length,0);
});

test("missing backend secret or malformed user ID cannot start registry sync",()=>{
 assert.throws(()=>new PulseRegistrySync({url,key:"",userId:uid}),Error);
 assert.throws(()=>new PulseRegistrySync({url,key:token,userId:"not-uuid"}),Error);
 assert.throws(()=>new PulseRegistrySync({url:"http://localhost",key:token,userId:uid}),Error);
 assert.throws(()=>new PulseRegistrySync({url,key:token,userId:uid,refreshMs:1000}),RangeError);
});
