import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assessScanWindow} from "../supabase/functions/pulse-scan-auto/scan-window-quality.mjs";
const base = () => ({startedAtMs:1_000_000,finishedAtMs:1_030_010,durationMs:30_000,
  connectedAtMs:1_000_150, disconnectedAtMs:null,openAtEnd:true,controlErrors:[]});

test("connected for the observed window without control errors qualifies, not as full market coverage",()=>{
  const q=assessScanWindow(base());
  assert.equal(q.complete,true);
  assert.equal(q.full_market_coverage_proven,false);
  assert.equal(q.subscriptions_acknowledged,false);
});
test("late connection, never connected and truncated window fail closed",()=>{
  for(const changes of [
    {connectedAtMs:1_010_000}, {connectedAtMs:null}, {finishedAtMs:1_015_000}
  ]) assert.equal(assessScanWindow({...base(),...changes}).complete,false);
});
test("early close with normal code or closed-at-end fails closed",()=>{
  assert.ok(assessScanWindow({...base(),disconnectedAtMs:1_012_000}).issues.includes("EARLY_DISCONNECT"));
  assert.ok(assessScanWindow({...base(),openAtEnd:false}).issues.includes("NOT_OPEN_AT_WINDOW_END"));
});
test("provider error and malformed controlErrors never qualify",()=>{
  assert.ok(assessScanWindow({...base(),controlErrors:["PROVIDER_ERROR"]}).issues.includes("PROVIDER_CONTROL_ERRORS"));
  assert.equal(assessScanWindow({...base(),controlErrors:null}).complete,false);
});
test("auto scanner gates persisted candidates and lease verified on the quality result",()=>{
  const src=readFileSync(new URL("../supabase/functions/pulse-scan-auto/index.ts",import.meta.url),"utf8");
  assert.match(src,/assessScanWindow\(/);
  assert.match(src,/const status = scanQuality.complete \? "complete" : "error";/);
  assert.match(src,/if\(scanQuality.complete\)await insertCandidates\(userId, scan.id, ranked\);/);
  assert.match(src,/verified=scanQuality.complete;/);
  assert.match(src,/disconnectedAtMs=Date\.now\(\)/);
  assert.match(src,/if\(!captureActive\)return;/);
});
