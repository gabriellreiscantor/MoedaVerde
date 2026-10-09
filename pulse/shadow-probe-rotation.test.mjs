import test from "node:test";
import assert from "node:assert/strict";
import {selectProbeWallets, MAX_PROBE_WALLETS} from "../supabase/functions/pulse-benchmark-feeds/probe-rotation.mjs";

const registry = [
  {address:"B1",category:"B",enabled:true},
  ...["C1","C2","C3","C4","C5"].map(address=>({address,category:"C",enabled:true})),
];

test("preserve B priority, sample no more than five wallets", () => {
  for(let w=0;w<8;w++){
    const r=selectProbeWallets(registry,w);
    assert.equal(r.selected.length,5);
    assert.equal(r.selected.filter(x=>x.category==="B").length,1);
    assert.ok(r.selected.some(x=>x.address==="B1"));
    assert.equal(r.counts.total_available,6);
    assert.equal(MAX_PROBE_WALLETS,5);
  }
});

test("all five C wallets appear after consecutive windows", () => {
  const cMints=new Set();
  for(let i=0;i<5;i++) for(const row of selectProbeWallets(registry,i).selected)
    if(row.category==="C") cMints.add(row.address);
  assert.deepEqual([...cMints].sort(),["C1","C2","C3","C4","C5"]);
});

test("exclude blocked, disabled, duplicates, and missing wallets", () => {
  const data=[...registry,{address:"B1",category:"B",enabled:true},
    {address:"disabled",category:"B",enabled:false},
    {address:"blocked",category:"BLOCKED",enabled:true},
    {address:"",category:"C",enabled:true}];
  const r=selectProbeWallets(data,0);
  assert.equal(r.counts.total_available,6);
  assert.equal(new Set(r.selected.map(x=>x.address)).size,r.selected.length);
});

test("more than five B wallets also rotate without exceeding cap", () => {
  const rows=Array.from({length:7},(_,i)=>({address:"B"+i,category:"B",enabled:true}));
  const picked=new Set();
  for(let i=0;i<7;i++) {
    const r=selectProbeWallets(rows,i);
    assert.equal(r.selected.length,5);
    r.selected.forEach(x=>picked.add(x.address));
  }
  assert.equal(picked.size,7);
});

test("reject invalid selection parameters", () => {
  assert.throws(()=>selectProbeWallets(registry,-1),RangeError);
  assert.throws(()=>selectProbeWallets(registry,0,0),RangeError);
  assert.throws(()=>selectProbeWallets(registry,1.1),RangeError);
});
