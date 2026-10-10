// Read-only signal-source evidence: activity is not strategy profitability.
// No scoring, copy permission, registry writes, or real trading authorization.
export function auditSignalSourceQuality(walletSamples,windows,eventEvidence,nowMs=Date.now()){
 if(!Array.isArray(windows)||!Number.isFinite(nowMs))throw new TypeError("SIGNAL_SOURCE_INVALID");
 if(walletSamples?.status!=="SHADOW_SAMPLED_WALLET_ACTIVITY"||
    eventEvidence?.status!=="COMPLETE_WINDOW_SAMPLE")
  return {status:"INCONCLUSIVE_EVIDENCE",approved_for_B_promotion:false,
   approved_for_live_execution:false,reason:"INCOMPLETE_WALLET_WINDOW_SAMPLE"};
 const bs=walletSamples.wallets.filter(x=>x.category==="B");
 const cs=walletSamples.wallets.filter(x=>x.category==="C");
 const bSelected=bs.reduce((n,x)=>n+x.selected_windows,0);
 const bBuys=bs.reduce((n,x)=>n+x.buy_events,0);
 const cBuys=cs.reduce((n,x)=>n+x.buy_events,0);
 const quote=(windows.reduce((s,w)=>s+Number(w?.provider_status?.shadow_quote_quality?.quoted_entries||0),0));
 const passes=(windows.reduce((s,w)=>s+Number(w?.provider_status?.shadow_quote_quality?.pass_signals||0),0));
 const pumpportal=windows.reduce((s,w)=>s+Number(w?.pumpportal_events||0),0);
 const sources=windows.reduce((s,w)=>s+Number(w?.provider_status?.latency_observability?.source_timestamps_present||0),0);
 const blockers=[];
 if(!bs.length)blockers.push("NO_REGISTERED_B");
 else if(!bSelected)blockers.push("B_NOT_SAMPLED");
 else if(!bBuys)blockers.push("NO_B_BUY_IN_SAMPLED_WINDOWS");
 if(!passes)blockers.push("NO_RECENT_PASS");
 if(passes>quote)blockers.push("PASS_WITHOUT_QUOTED_ENTRY");
 if(!quote)blockers.push("NO_RECENT_QUOTED_ENTRY");
 if(!pumpportal)blockers.push("NO_PAIRED_SECONDARY_FEED_EVENTS");
 if(!sources)blockers.push("SOURCE_TIMESTAMP_NOT_OBSERVED");
 blockers.push("NO_REAL_EXECUTION_OR_FULL_COST_PROOF");
 return {status:"OBSERVATION_ONLY_NOT_VALIDATED",scope:"LATEST_SAMPLED_WINDOWS",
  observed_window_count:walletSamples.windows, b_wallets:bs.length,
  b_selected_windows:bSelected,b_buy_events:bBuys,
  c_buy_events:cBuys,pass_signals:passes,quoted_entries:quote,
  pumpportal_events:pumpportal,source_timestamp_observations:sources,
  scanner_stale:walletSamples.scanner_stale===true,
  sampled_event_count:eventEvidence.sampled_event_count,
  blockers,approved_for_B_promotion:false,approved_for_live_execution:false,
  note:"A large count of C events cannot establish a profitable copy strategy, promote C to B, or prove a B source is inactive outside observed windows."};
}
