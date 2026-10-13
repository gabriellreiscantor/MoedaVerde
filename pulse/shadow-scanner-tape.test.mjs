import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createScanTape} from "../supabase/functions/pulse-scan-auto/scanner-tape.mjs";
import {uniqueEventEvidence} from "../supabase/functions/pulse-scan-auto/event-persistence.mjs";
const sig="2tmXveToixzy8EAxdmPK7T89zKYwC6o4qKHgbdBUo2unCL8F79y3jvfwwa63We5tWQg2gwGvh6tMeQzWBSY3Mpek";
const trade=(extra={})=>({signature:sig,txType:"buy",mint:"Ak3fEQEXNCyVwXuhzxejmfuVELBPmqhsDFJaV8M6pump",traderPublicKey:"BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s",source:"pumpswap",solAmount:0.1,...extra});
test("stores only bounded original received events with explicit evidence scope",()=>{
 const t=createScanTape();t.receive(trade(),1791864000000);
 const x=t.snapshot();
 assert.equal(x.events.length,1);
 assert.equal(x.events[0].receivedTsMs,1791864000000);
 assert.equal(x.events[0].raw.source,"pumpswap");
 assert.equal(x.events[0].sourceEventTsMs,null);
 assert.equal(uniqueEventEvidence(x.events).length,1);
 assert.equal(x.report.continuous_feed_proven,false);
});
test("same signature with distinct transactions never collapsed",()=>{
 const t=createScanTape();t.receive(trade(),1791864000000);t.receive(trade({txType:"sell"}),1791864000001);
 assert.equal(t.snapshot().events.length,0);
 assert.equal(t.snapshot().report.conflicting_signatures_excluded,1);
});
test("limited sample discloses drops and ignores untrustworthy IDs",()=>{
 const t=createScanTape({limit:1});
 t.receive(trade(),1791864000000);
 t.receive(trade({signature:"4y9qvCm4YGLF1JHJkj7MajUzCbMesfCgHvmRABx4rmrb6NNaYSytaKxNbycxBZ29mBbLZoEzD1ctfbAni7rpTZ4t"}),1791864000001);
 assert.equal(t.snapshot().report.sample_cap_exceeded,1);
 const bad=createScanTape();bad.receive(trade({signature:"bad"}),1791864000000);
 assert.equal(bad.snapshot().report.unverifiable_excluded,1);
});
test("scan does not persist in websocket hot path and never submits orders",()=>{
 const s=readFileSync(new URL("../supabase/functions/pulse-scan-auto/index.ts",import.meta.url),"utf8");
 assert.ok(s.indexOf("captureActive=false;")<s.indexOf("await persistCapturedEvents("));
 assert.match(s,/scanner_tape_persistence:/);
 assert.match(s,/scanner_sample_scope:/);
 assert.doesNotMatch(s,/sendTransaction\s*\(/);
});
