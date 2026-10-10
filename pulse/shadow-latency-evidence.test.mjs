import test from "node:test";
import assert from "node:assert/strict";
import {summarizeLatencyEvidence} from "../supabase/functions/pulse-benchmark-feeds/latency-evidence.mjs";
test("missing provider source timestamp remains unknown, not a zero-ms feed",()=>{
 const r=summarizeLatencyEvidence([{sourceEventTsMs:null},{sourceEventTsMs:undefined}],
 [{received_to_decision_ms:0.213,engine_only_ms:0.016},{received_to_decision_ms:1.507,engine_only_ms:0.044}],[]);
 assert.equal(r.provider_events_seen,2);
 assert.equal(r.source_timestamps_present,0);
 assert.equal(r.source_to_receiver_latency_verified,false);
 assert.equal(r.receive_to_decision_p95_ms,1.442);
 assert.equal(r.engine_only_p95_ms,0.043);
 assert.equal(r.receive_to_quote_ready_p95_ms,null);
 assert.equal(r.entry_delay_zero_is_baseline_model,true);
 assert.equal(r.max_copy_latency_gate_enforced_in_benchmark,false);
 assert.equal(r.executable_order_latency_measured,false);
});
test("local quote readiness is monotonic instrumentation, not an executable fill",()=>{
 const r=summarizeLatencyEvidence(
 [{sourceEventTsMs:1790000000000}],
 [{received_to_decision_ms:0.88,engine_only_ms:0.02}],
 [{metadata:{quote_ready_after_receive_ms:1.25}},{metadata:{quote_ready_after_receive_ms:2.75}}]);
 assert.equal(r.local_quote_ready_count,2);
 assert.equal(r.receive_to_quote_ready_p50_ms,2);
 assert.equal(r.receive_to_quote_ready_p95_ms,2.675);
 assert.equal(r.source_to_receiver_latency_verified,false);
 assert.equal(r.source_to_receiver_reason,"PROVIDER_CLOCK_AND_TRANSPORT_UNVERIFIED");
});
test("zero samples stay unknown; invalid values do not become false latency",()=>{
 const r=summarizeLatencyEvidence([],[{received_to_decision_ms:null,engine_only_ms:-1}],
 [{metadata:{quote_ready_after_receive_ms:"1.2"}}]);
 assert.equal(r.receive_to_decision_p50_ms,null);
 assert.equal(r.engine_only_p95_ms,null);
 assert.equal(r.receive_to_quote_ready_p50_ms,null);
 assert.throws(()=>summarizeLatencyEvidence(null,[],[]),TypeError);
});
