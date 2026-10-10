import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { selectProbeWallets } from "../supabase/functions/pulse-benchmark-feeds/probe-rotation.mjs";

const source=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts",import.meta.url),"utf8");
const wallets=[
  ...Array.from({length:4},(_,i)=>({address:"B"+i,category:"B",enabled:true})),
  ...Array.from({length:9},(_,i)=>({address:"C"+i,category:"C",enabled:true})),
];

test("manual SHADOW benchmark holds at most five anonymous provider subscriptions",()=>{
  for(let tick=0;tick<20;tick++){
    const selected=selectProbeWallets(wallets,tick,2).selected;
    const tokenSlots=5-selected.length;
    assert.ok(selected.length<=2);
    assert.ok(tokenSlots>=3);
    assert.ok(selected.length+tokenSlots<=5);
    assert.ok(selected.every(x=>x.category==="B"||x.category==="C"));
  }
});

test("production benchmark applies same constrained two-wallet replay-priority budget",()=>{
  assert.match(source,/const ANONYMOUS_FEED_SLOTS = 5/);
  assert.match(source,/const WALLET_PROBE_SLOTS = 2/);
  assert.match(source,/selectActivityAwareProbeWallets\(/);
  assert.match(source,/Math\.floor\(selectionNowMs \/ PROBE_WINDOW_MS\),WALLET_PROBE_SLOTS/);
  assert.match(source,/activity_lookup_status:/);
  assert.match(source,/PARTIAL_HISTORY_FAIR_ROTATION/);
  assert.match(source,/activity_sample_capped_wallets:/);
  assert.match(source,/wallet:\s*\`eq\.\$\{wallet\.address\}\`/);
  assert.match(source,/MAX_RESERVE_SUBSCRIPTIONS = Math\.max\(0, ANONYMOUS_FEED_SLOTS - wallets\.length\)/);
  assert.match(source,/pumpdevSubscriptions\.size >= MAX_RESERVE_SUBSCRIPTIONS/);
});

test("missing observed token streams are explicitly audited",()=>{
  assert.match(source,/missing_token_stream_count:/);
  assert.match(source,/rejected_entry_no_valid_reserves:/);
  assert.match(source,/no_token_stream_reason/);
  assert.match(source,/max_anonymous_subscriptions:/);
  assert.match(source,/anonymous_feed_budget:/);
});

test("free token stream is unsubscribed before capacity is released",()=>{
  const unsubIndex=source.indexOf("pumpdevSocket.send(JSON.stringify({method:\"unsubscribeTokenTrade\"");
  const releaseIndex=source.indexOf("pumpdevSubscriptions.delete(mint)",unsubIndex);
  assert.ok(unsubIndex>=0&&releaseIndex>unsubIndex,"Unsubscribe must precede release");
  assert.match(source,/Slots remain reserved during the tail; never oversubscribe/);
  assert.match(source,/const anyStillOpen/);
});

test("invalid shadow entry quotes do not burn scarce token stream slots",()=>{
  assert.match(source,/if \(!entry\) \{/);
  assert.match(source,/invalidQuoteReasons\.set\(event\.signature/);
  assert.match(source,/if \(pumpdevSubscriptions\.has\(event\.mint\)\) return/);
});

test("one B stays selected while C rotates; three token quote slots stay free",()=>{
  const registry=[{address:"B1",category:"B",enabled:true},
    ...Array.from({length:5},(_,i)=>({address:"C"+i,category:"C",enabled:true}))];
  const seenC=new Set();
  for(let window=0;window<5;window++){
    const r=selectProbeWallets(registry,window,2);
    assert.equal(r.selected.length,2);
    assert.ok(r.selected.some(x=>x.address==="B1"));
    assert.equal(r.selected.filter(x=>x.category==="C").length,1);
    r.selected.filter(x=>x.category==="C").forEach(x=>seenC.add(x.address));
    assert.equal(5-r.selected.length,3);
  }
  assert.equal(seenC.size,5);
});
