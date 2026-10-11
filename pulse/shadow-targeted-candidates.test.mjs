import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {selectTargetedCandidates,summarizeTargetedObservation,
  TARGETED_CANDIDATE_LIMIT,TARGETED_SCAN_MAX_AGE_MS} from "../supabase/functions/pulse-benchmark-feeds/targeted-candidates.mjs";
const B="9qz7cWBqYBP2TnGfzMmxX64G4PQip7HtogjPBBnMhWpw";
const c1="C9nUBXomUT9HZksfdFtG23krkB4zftuqBj1boKHYkbmX";
const c2="9JhbsjpSQJVGst9aWhuR7MEJLwYaTSWHYNHWLTGwm51j";
const c3="G6LAmk6vpFVGboBADzd6nSNe7NUp5gy28WYrQdz6yMff";
const now=Date.parse("2026-10-11T00:20:00.000Z");
const scan={id:"scan-123",status:"complete",mode:"shadow",created_at:new Date(now-8*60000).toISOString()};
const list=[
 {address:c1,activity_score:65.667,category_suggestion:"B",buy_count:1,buy_sol_total:4.177778},
 {address:c2,activity_score:51.211,category_suggestion:"B",buy_count:2,buy_sol_total:3.456835},
 {address:c3,activity_score:30.407,category_suggestion:"C",buy_count:1,buy_sol_total:1.82716}
];
test("the two strongest latest-scan suggestions remain C-only observation",()=>{
 const x=selectTargetedCandidates(scan,list,[{address:B,category:"B"}],now);
 assert.equal(TARGETED_CANDIDATE_LIMIT,2);
 assert.deepEqual(x.selected.map(z=>z.address),[c1,c2]);
 assert.ok(x.selected.every(z=>z.category==="C"&&z.probe_source==="TARGETED_SCANNER_C_OBSERVE_ONLY"));
 assert.ok(x.selected.every(z=>z.scanner_suggestion==="B"));
 assert.equal(x.B_eligible_count,0);
 assert.equal(x.automatically_promoted,false);
});
test("registered disabled or BLOCKED wallets are excluded, never bypassed",()=>{
 const x=selectTargetedCandidates(scan,list,[{address:c1,category:"BLOCKED",enabled:false}],now);
 assert.deepEqual(x.selected.map(z=>z.address),[c2,c3]);
});
test("stale, incomplete and real-mode scanner records do not become sources",()=>{
 for(const st of [
  {...scan,created_at:new Date(now-TARGETED_SCAN_MAX_AGE_MS-1).toISOString()},
  {...scan,status:"error"},
  {...scan,mode:"live"},
  {...scan,created_at:new Date(now+1000).toISOString()},
  null
 ]){
  const result=selectTargetedCandidates(st,list,[],now);
  assert.equal(result.selected.length,0);
  assert.equal(result.status,"NO_RECENT_COMPLETED_SHADOW_SCAN");
 }
});
test("bad addresses, negative or fabricated volume and duplicates are rejected",()=>{
 const x=selectTargetedCandidates(scan,[
  {address:"fake",activity_score:10000,category_suggestion:"B",buy_count:1,buy_sol_total:90},
  {...list[0],buy_sol_total:0},
  {...list[1],category_suggestion:"A"},
  {...list[2]},list[2]
 ],[],now);
 assert.deepEqual(x.selected.map(z=>z.address),[c3]);
});
test("targeted 30s results are per-wallet, deduped by provider and signature",()=>{
 const selected=selectTargetedCandidates(scan,list,[],now).selected;
 const events=[
  {wallet:c1,provider:"pumpdev",signature:"tx1",side:"BUY",mint:"mintA"},
  {wallet:c1,provider:"pumpdev",signature:"tx1",side:"BUY",mint:"mintA"},
  {wallet:c1,provider:"pumpdev",signature:"tx2",side:"SELL",mint:"mintA"},
  {wallet:c2,provider:"pumpdev",signature:"tx3",side:"BUY",mint:"mintB"},
  {wallet:B,provider:"pumpdev",signature:"tx4",side:"BUY",mint:"mintC"}
 ];
 const z=summarizeTargetedObservation(selected,events);
 assert.deepEqual(z.map(x=>[x.observed_events,x.observed_buys,x.observed_sells,x.distinct_mints]),[[2,1,1,1],[1,1,0,1]]);
 assert.ok(z.every(x=>x.category==="C"&&!x.automatically_promoted&&!x.execution_proven));
});
test("production backend uses only server-side current scan and forbids targeted PASS and entry",()=>{
 const code=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts",import.meta.url),"utf8");
 assert.match(code,/body\.mode==="candidate_observation"/);
 assert.match(code,/loadTargetedCandidates\(userId,probeLookup\.registry_all\)/);
 assert.match(code,/user_id:"eq\."\+userId,scan_id:"eq\."\+scan\.id/);
 assert.match(code,/const gate = decideShadowCopy\(/);
 assert.match(code,/category: targetedMode \? "C" : category/);
 assert.match(code,/const decision = targetedMode \? "SKIP" : gate\.decision/);
 assert.match(code,/const skipReason = targetedMode \? "TARGETED_OBSERVE_ONLY_CATEGORY_C" : gate\.skipReason/);
 assert.match(code,/if\(targetedMode && \(passSignals!==0\|\|shadowEntries\.length!==0\)\)/);
 assert.match(code,/probe_mode:targetedMode\?"CANDIDATE_OBSERVE_ONLY"/);
 assert.match(code,/event_persistence: eventPersistence/);
 assert.doesNotMatch(code,/sendTransaction\(/);
 assert.doesNotMatch(code,/signTransaction\(/);
});
test("Scanner HTML has the real named button, visible evidence row, and JS calls explicit observation mode",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(html,/<button id="targetObserveBtn"[^>]*>TOP 2 DO SCANNER 1 · OBSERVAR 30S<\/button>/);
 assert.match(html,/id="targetObserveRows"/);
 assert.match(js,/el\("targetObserveBtn"\)\.onclick=observeTopCandidates/);
 assert.match(js,/body:\{duration_ms:30000,mode:"candidate_observation"\}/);
 assert.match(js,/if\(state\.probeBusy\)/);
 assert.match(js,/renderTargetedObservation\(\)/);
});
