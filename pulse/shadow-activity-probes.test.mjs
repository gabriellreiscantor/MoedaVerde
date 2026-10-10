import test from "node:test";
import assert from "node:assert/strict";
import {selectActivityAwareProbeWallets,ACTIVITY_LOOKBACK_MS} from "../supabase/functions/pulse-benchmark-feeds/activity-probes.mjs";
const base=Date.parse("2026-10-10T22:00:00Z");
const B={address:"B_MAIN",category:"B",enabled:true};
const C=Array.from({length:5},(_,i)=>({address:"C"+i,category:"C",enabled:true}));
const hot={address:"C_HOT",category:"C",enabled:true,probe_source:"DISCOVERY_OBSERVE_ONLY"};
const registry=[B,...C,hot];
const at=(delay)=>new Date(base-delay).toISOString();
const hotEvents=Array.from({length:12},(_,i)=>({wallet:hot.address,side:i<6?"BUY":"SELL",signature:"H"+i,received_ts:at(7200000+i*10)}));
test("B remains the only trade-eligible wallet, C only observation; max two subscriptions",()=>{
 for(let i=0;i<16;i++){
  const r=selectActivityAwareProbeWallets(registry,hotEvents,i,2,base);
  assert.equal(r.selected.length,2);
  assert.equal(r.selected[0].address,B.address);
  assert.equal(r.selected[1].category,"C");
  assert.equal(r.counts.selected_B,1);
  assert.equal(r.counts.selected_C,1);
  assert.equal(r.counts.total_available,7);
  assert.ok(r.selected.every(x=>x.enabled!==false));
 }
});
test("one half of windows prioritizes historically observed C; others explore all C wallets",()=>{
 const seen=new Set();
 for(let i=0;i<12;i++){
  const r=selectActivityAwareProbeWallets(registry,hotEvents,i,2,base);
  if(i%2===0){
   assert.equal(r.activity_probe.mode,"HISTORICAL_C_PRIORITY");
   assert.equal(r.selected[1].address,"C_HOT");
   assert.equal(r.activity_probe.priority_selected,true);
  }else{
   assert.equal(r.activity_probe.mode,"FAIR_C_EXPLORATION");
   seen.add(r.selected[1].address);
  }
 }
 assert.deepEqual([...seen].sort(),C.map(x=>x.address).concat(hot.address).sort());
});
test("no evidence, stale data, duplicate tx or fabricated future timestamps never grant activity priority",()=>{
 const raw=[{wallet:"C_HOT",side:"BUY",signature:"same",received_ts:at(10000)}];
 const duplicates=Array.from({length:20},()=>({...raw[0]}));
 const stale=Array.from({length:20},(_,i)=>({wallet:"C_HOT",side:"BUY",signature:"old"+i,received_ts:at(ACTIVITY_LOOKBACK_MS+5000)}));
 const future=Array.from({length:20},(_,i)=>({wallet:"C_HOT",side:"BUY",signature:"future"+i,received_ts:at(-5000)}));
 const x=selectActivityAwareProbeWallets(registry,[...duplicates,...stale,...future],0,2,base);
 assert.equal(x.activity_probe.mode,"FAIR_ROTATION_NO_RECENT_EVIDENCE");
 assert.equal(x.activity_probe.eligible_C_count,0);
 assert.equal(x.activity_probe.priority_selected,false);
 const empty=selectActivityAwareProbeWallets(registry,[],4,2,base);
 assert.equal(empty.rotation_policy,"B_PRIORITY_C_ROTATES_BY_30S_WINDOW");
});
test("never prioritize BLOCKED, disabled, unknown or B wallets based on activity",()=>{
 const blocked={address:"C_BLOCK",category:"BLOCKED",enabled:true};
 const off={address:"C_OFF",category:"C",enabled:false};
 const rows=[B,...C,blocked,off];
 const activity=["C_BLOCK","C_OFF","NOT_REGISTERED","B_MAIN"].flatMap((wallet,j)=>Array.from({length:9},(_,i)=>({
  wallet,side:"BUY",signature:wallet+i,received_ts:at(7000+j+i)
 })));
 const out=selectActivityAwareProbeWallets(rows,activity,6,2,base);
 assert.equal(out.activity_probe.eligible_C_count,0);
 assert.ok(out.selected.every(x=>x.address!==blocked.address&&x.address!==off.address));
 assert.equal(out.selected[0].category,"B");
});
test("fresh but low-information sell-only wallets do not displace explorer",()=>{
 const history=Array.from({length:40},(_,i)=>({wallet:"C_HOT",side:"SELL",signature:"S"+i,received_ts:at(i)}));
 const out=selectActivityAwareProbeWallets(registry,history,0,2,base);
 assert.equal(out.activity_probe.eligible_C_count,0);
});
test("invalid roster/rows must fail; single-slot B remains B",()=>{
 assert.throws(()=>selectActivityAwareProbeWallets(null,[],0,2,base),TypeError);
 assert.throws(()=>selectActivityAwareProbeWallets([],null,0,2,base),TypeError);
 const s=selectActivityAwareProbeWallets(registry,hotEvents,0,1,base);
 assert.equal(s.selected.length,1);
 assert.equal(s.selected[0].category,"B");
});
