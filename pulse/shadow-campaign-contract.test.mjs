import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");

test("SHADOW batch has real controls and visible 30-trade evidence counters",()=>{
  const html=read("./index.html");
  for(const id of ["campaignStartBtn","campaignStopBtn","campaignClosed","campaignQualified",
    "campaignOpen","campaignWindows","campaignStatus","campaignDiagnostics"]) {
    assert.match(html,new RegExp('id="'+id+'"'));
  }
  const script=read("./dashboard.js"),policy=read("./shadow-campaign-policy.mjs");
  assert.match(script,/até 6 janelas de 30 segundos/);
  assert.match(policy,/SHADOW_CAMPAIGN_MAX_WINDOWS\s*=\s*6/);
});

test("each run follows existing real authenticated benchmark and exit endpoints",()=>{
  const src=read("./dashboard.js");
  assert.match(src,/sb\.functions\.invoke\("pulse-benchmark-feeds",\{body:\{duration_ms:30000\}\}\)/);
  assert.match(src,/sb\.functions\.invoke\("pulse-exit-window",\{body:\{duration_ms:30000\}\}\)/);
  assert.match(src,/sb\.functions\.invoke\("pulse-shadow-report",\{body:\{\}\}\)/);
  assert.match(src,/summarizeShadowCampaign\(report,/);
});

test("only persisted DB CLOSED and OPEN counts are presented to operator",()=>{
  const src=read("./dashboard.js");
  assert.match(src,/select\("id",\{count:"exact",head:true\}\)\.eq\("status","CLOSED"\)/);
  assert.match(src,/select\("id",\{count:"exact",head:true\}\)\.eq\("status","OPEN"\)/);
  assert.match(src,/shouldContinueShadowCampaign/);
});

test("stop request, lost visibility, session change, and per-window error stop batch",()=>{
  const src=read("./dashboard.js");
  assert.match(src,/stopRequested=true/);
  assert.match(src,/document\.visibilityState==="visible"/);
  assert.match(src,/state\.session\?\.user\?\.id===userId/);
  assert.match(src,/if\(run\.error\|\|!run\.data\|\|run\.data\.ok!==true\)/);
  assert.match(src,/finally\{\s*b\.running=false/);
});

test("batch is shadow-only; no real orders, no simulated sample creation",()=>{
  const src=read("./dashboard.js");
  const from=src.indexOf("async function startShadowCampaign(){");
  const to=src.indexOf("async function benchmarkFeeds(){",from);
  assert.ok(from>=0&&to>from);
  const block=src.slice(from,to);
  assert.doesNotMatch(block,/signTransaction\s*\(|sendTransaction\s*\(/);
  assert.doesNotMatch(block,/\.insert\(|\.upsert\(/);
});
