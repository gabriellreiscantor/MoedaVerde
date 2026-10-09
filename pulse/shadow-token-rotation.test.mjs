import test from "node:test";
import assert from "node:assert/strict";
import { createTokenRotation } from "../supabase/functions/pulse-scan-wallets/token-rotation.mjs";

test("scanner default reserves one anonymous slot for new-token stream",()=>{
  const r=createTokenRotation();
  for(let i=1;i<=5;i++)r.onLaunch("t"+i,0);
  assert.equal(r.snapshot(0).concurrent_subscriptions,4);
  assert.equal(r.snapshot(0).max_concurrent,4);
  assert.equal(r.snapshot(0).unique_tokens_subscribed,4);
});

test("first five launches subscribed, sixth queued, cap never exceeded",()=>{
  const r=createTokenRotation({maxConcurrent:5});
  for(let i=1;i<=5;i++)assert.deepEqual(r.onLaunch("t"+i,0),{subscribe:["t"+i],unsubscribe:[]});
  assert.deepEqual(r.onLaunch("t6",100),{subscribe:[],unsubscribe:[]});
  assert.equal(r.snapshot(100).concurrent_subscriptions,5);
  assert.equal(r.snapshot(100).unique_tokens_subscribed,5);
});

test("rotate after minimum dwell, unsub before new token subscription",()=>{
  const r=createTokenRotation({maxConcurrent:5});
  for(let i=1;i<=6;i++)r.onLaunch("t"+i,0);
  assert.deepEqual(r.rotate(6999),{subscribe:[],unsubscribe:[]});
  assert.deepEqual(r.rotate(7000),{subscribe:["t6"],unsubscribe:["t1"]});
  assert.equal(r.isActive("t1"),false);
  assert.equal(r.isActive("t6"),true);
  assert.equal(r.snapshot(7000).unique_tokens_subscribed,6);
  assert.equal(r.snapshot(7000).concurrent_subscriptions,5);
});

test("fast launch bursts prefer fresh mints while maintaining simultaneous limit",()=>{
  const r=createTokenRotation({maxConcurrent:5});
  for(let i=1;i<=5;i++)r.onLaunch("t"+i,0);
  for(let i=6;i<=14;i++)r.onLaunch("t"+i,i*10);
  const result=r.rotate(7100);
  assert.deepEqual(result,{subscribe:["t14"],unsubscribe:["t1"]});
  assert.equal(r.snapshot(7100).concurrent_subscriptions,5);
  assert.equal(r.snapshot(7100).unique_launches_seen,14);
  assert.equal(r.snapshot(7100).unique_tokens_subscribed,6);
  assert.ok(r.snapshot(7100).coverage_ratio_of_seen<1);
});

test("expired launches are discarded, never counted as watched",()=>{
  const r=createTokenRotation({maxConcurrent:5,maxPendingAgeMs:1000});
  for(let i=1;i<=5;i++)r.onLaunch("t"+i,0);
  r.onLaunch("t6",100);
  assert.deepEqual(r.rotate(7000),{subscribe:[],unsubscribe:[]});
  const metrics=r.snapshot(7000);
  assert.equal(metrics.unique_tokens_subscribed,5);
  assert.equal(metrics.launches_not_subscribed,1);
  assert.equal(metrics.pending_dropped_or_expired,1);
});

test("old token cannot be reactivated by duplicate create; invalid mint rejected",()=>{
  const r=createTokenRotation({maxConcurrent:5});
  for(let i=1;i<=6;i++)r.onLaunch("t"+i,0);
  r.rotate(7000);
  assert.deepEqual(r.onLaunch("t1",7200),{subscribe:[],unsubscribe:[]});
  assert.deepEqual(r.onLaunch("",7200),{subscribe:[],unsubscribe:[]});
  assert.equal(r.snapshot(7200).unique_launches_seen,6);
});

test("pending queue remains bounded and parameters validated",()=>{
  const r=createTokenRotation({maxConcurrent:5,maxPending:2});
  for(let i=1;i<=10;i++)r.onLaunch("t"+i,0);
  assert.equal(r.snapshot(100).pending_launches,2);
  assert.equal(r.snapshot(100).pending_dropped_or_expired,3);
  assert.equal(r.snapshot(100).concurrent_subscriptions,5);
  assert.throws(()=>createTokenRotation({maxConcurrent:0}),RangeError);
});
