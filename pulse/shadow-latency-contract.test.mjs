import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const edge=read("../supabase/functions/pulse-benchmark-feeds/index.ts");
const entry=read("../supabase/functions/pulse-benchmark-feeds/quote-builder.mjs");
const view=read("./index.html"),dashboard=read("./dashboard.js");
test("benchmark uses monotonic receipt-to-decision timing, not Date.now rounded to zero",()=>{
 assert.match(edge,/const receivedPerfMs = performance\.now\(\)/);
 assert.match(edge,/const decisionPerfMs=performance\.now\(\)/);
 assert.match(edge,/decisionPerfMs - receivedPerfMs/);
 assert.match(edge,/decisionPerfMs - engineStart/);
 assert.doesNotMatch(edge,/received_to_decision_ms:\s*Math\.max\(0, decisionTsMs - receivedTsMs\)/);
});
test("quote readiness is separate from theoretical zero-delay entry",()=>{
 assert.match(entry,/entry_delay_ms:0/);
 assert.match(edge,/quoteReadyPerfMs-event\.receivedPerfMs/);
 assert.match(edge,/entry_delay_zero_is_model_baseline = true/);
 assert.match(edge,/PUMPDEV_RECEIVE_TO_LOCAL_MODEL_NO_TRANSACTION/);
 assert.match(edge,/summarizeLatencyEvidence\(captured,/);
 assert.match(edge,/latency_observability: latencyEvidence/);
});
test("UI labels only measurable local latency; incomplete provider comparison is not paired",()=>{
 assert.match(view,/Latência interna/);
 assert.doesNotMatch(view,/<h2>Latência real<\/h2>/);
 assert.match(dashboard,/SEM PAREAMENTO/);
 assert.match(dashboard,/source_timestamps_present/);
 assert.match(dashboard,/local_quote_ready_count/);
 assert.match(dashboard,/Atraso blockchain/);
});
test("no hidden trade route or risk change in telemetry",()=>{
 assert.match(edge,/const gate = decideShadowCopy/);
 assert.match(edge,/shadow_position_cap: MAX_SHADOW_POSITIONS/);
 assert.doesNotMatch(edge,/sendTransaction\s*\(/);
 assert.doesNotMatch(edge,/signTransaction\s*\(/);
});
