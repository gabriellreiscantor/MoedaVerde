import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createSourceTimeAudit,diagnoseSourceTime} from "./src/source-time-diagnostics.mjs";
import {normalizePumpDevTrade,normalizePumpPortalTrade} from "./src/normalize.mjs";
const receipt = 1791840000123;

test("epoch seconds, milliseconds, timezone ISO keep field, unit, and signed delta",()=>{
 for(const [value,unit] of [[1791840000,"epoch_seconds"],[receipt,"epoch_milliseconds"],[new Date(receipt).toISOString(),"iso8601_with_timezone"]]){
  const r=diagnoseSourceTime({blockTime:value},receipt);
  assert.equal(r.unit,unit);
  assert.equal(r.field,"blockTime");
  assert.equal(r.source_semantics,"BLOCK_TIME_NOT_EMISSION");
  assert.equal(r.feed_latency_proven,false);
  assert.ok(Number.isInteger(r.signed_clock_delta_ms));
 }
});
test("future timestamps preserve negative clock delta instead of zero-latency",()=>{
 const future=diagnoseSourceTime({timestamp:receipt+3000},receipt);
 assert.equal(future.clock_status,"FUTURE_SOURCE_CLOCK");
 assert.equal(future.signed_clock_delta_ms,-3000);
 assert.equal(future.feed_latency_proven,false);
 const close=diagnoseSourceTime({timestamp:receipt+50},receipt);
 assert.equal(close.clock_status,"CLOCK_SKEW_UNVERIFIED");
 assert.equal(close.signed_clock_delta_ms,-50);
});
test("missing, garbage, ambiguous epochs and naive dates remain untrusted",()=>{
 assert.equal(diagnoseSourceTime({},receipt).clock_status,"MISSING");
 for(const value of ["not-a-date","2026-10-12T00:00:00",1791840,NaN,true,0]){
  assert.equal(diagnoseSourceTime({timestamp:value},receipt).clock_status,"INVALID_SOURCE_TIMESTAMP");
 }
});
test("age thresholds do not become benchmark latency claims",()=>{
 const stale=diagnoseSourceTime({time:receipt-86_400_001},receipt);
 assert.equal(stale.clock_status,"LARGE_SOURCE_CLOCK_DELTA");
 assert.equal(stale.clocks_calibrated,false);
});
test("aggregate counts only observed normalized trades; omit raw payload",()=>{
 const a=createSourceTimeAudit();a.record({},receipt);a.record({timestamp:1791840000,secret:"never-persist"},receipt);
 const s=a.snapshot();assert.equal(s.observed_events,2);assert.equal(s.status_counts.MISSING,1);
 assert.equal(s.status_counts.UNVERIFIED_WALL_CLOCK_DELTA,1);
 assert.equal(s.unit_counts.epoch_seconds,1);assert.equal(s.feed_latency_proven,false);
 assert.doesNotMatch(JSON.stringify(s),/never-persist/);
});
test("node and both Edge Function helpers use exactly the same contract",()=>{
 const main=readFileSync(new URL("./src/source-time-diagnostics.mjs",import.meta.url),"utf8");
 for(const dir of ["pulse-scan-auto","pulse-scan-wallets"]){
  const peer=readFileSync(new URL(`../supabase/functions/${dir}/source-time-diagnostics.mjs`,import.meta.url),"utf8");
  assert.equal(main,peer);
 }
});
test("observer retains legacy decision delay but exposes falsifiable signed timing diagnostics",()=>{
 const raw={signature:"tx_123",mint:"mint",traderPublicKey:"wallet",txType:"buy",timestamp:receipt+3000};
 const portal=normalizePumpPortalTrade(raw,receipt);
 const dev=normalizePumpDevTrade(raw,receipt);
 assert.equal(portal.sourceToReceivedMs,0); // compatibility, not a latency observation.
 assert.equal(portal.sourceTiming.signed_clock_delta_ms,-3000);
 assert.equal(portal.sourceTiming.clock_status,"FUTURE_SOURCE_CLOCK");
 assert.equal(dev.sourceTiming.feed_latency_proven,false);
 assert.equal(dev.provider,"pumpdev");
});
test("observer keeps no-source-time events explicitly missing",()=>{
 const raw={signature:"tx_124",mint:"mint",traderPublicKey:"wallet",txType:"sell"};
 const n=normalizePumpDevTrade(raw,receipt);
 assert.equal(n.sourceEventTsMs,null);
 assert.equal(n.sourceTiming.clock_status,"MISSING");
 assert.equal(n.sourceToReceivedMs,null);
});
test("scanner audits are observational and never promote clock deltas to verified latency",()=>{
 for(const dir of ["pulse-scan-auto","pulse-scan-wallets"]){
  const source=readFileSync(new URL(`../supabase/functions/${dir}/index.ts`,import.meta.url),"utf8");
  assert.match(source,/createSourceTimeAudit\(\)/);
  assert.match(source,/sourceTimeAudit\.record\(raw,now\)/);
  assert.match(source,/timestamp_diagnostics:sourceTimeAudit\.snapshot\(\)/);
  assert.ok(source.indexOf("const dedupeResult=tradeDeduper.check(raw);") < source.indexOf("sourceTimeAudit.record(raw,now)"));
 }
});
