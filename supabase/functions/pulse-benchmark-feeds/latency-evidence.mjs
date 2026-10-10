// Pure, read-only latency evidence. Local processing is never a Solana fill.
const measured=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0;
const quantile=(items,p)=>{
 const data=items.filter(measured).sort((a,b)=>a-b);
 if(!data.length)return null;
 const at=(data.length-1)*p,lo=Math.floor(at),hi=Math.ceil(at);
 return Number((data[lo]+(data[hi]-data[lo])*(at-lo)).toFixed(3));
};
export function summarizeLatencyEvidence(events=[],signals=[],entries=[]){
 if(![events,signals,entries].every(Array.isArray))throw new TypeError("Expected telemetry arrays");
 const hasSource=events.filter(e=>measured(e?.sourceEventTsMs)&&e.sourceEventTsMs>0).length;
 const decisions=signals.map(s=>s?.received_to_decision_ms);
 const engine=signals.map(s=>s?.engine_only_ms);
 const quotes=entries.map(e=>e?.metadata?.quote_ready_after_receive_ms);
 return {
  status:"LOCAL_LATENCY_PARTIAL_NO_EXECUTION",
  source_timestamps_present:hasSource,
  provider_events_seen:events.length,
  source_to_receiver_latency_verified:false,
  source_to_receiver_reason:hasSource===0?"PROVIDER_TIMESTAMP_ABSENT":"PROVIDER_CLOCK_AND_TRANSPORT_UNVERIFIED",
  local_decisions_count:decisions.filter(measured).length,
  receive_to_decision_p50_ms:quantile(decisions,0.5),
  receive_to_decision_p95_ms:quantile(decisions,0.95),
  engine_only_p95_ms:quantile(engine,0.95),
  local_quote_ready_count:quotes.filter(measured).length,
  receive_to_quote_ready_p50_ms:quantile(quotes,0.5),
  receive_to_quote_ready_p95_ms:quantile(quotes,0.95),
  measured_clock:"MONOTONIC_PERFORMANCE_NOW",
  entry_delay_zero_is_baseline_model:true,
  max_copy_latency_gate_enforced_in_benchmark:false,
  executable_order_latency_measured:false,
  message:"Only local receive-to-decision and quote-model readiness are measured. No source-to-receive, RPC, transaction signing, priority inclusion, or fill evidence."
 };
}
