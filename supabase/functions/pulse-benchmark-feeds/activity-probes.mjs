// Cold-path priority for OBSERVE_ONLY C wallets, based solely on recorded
// Pulse events. This is historical sampling evidence, NOT live presence,
// wallet quality, a profit signal, or permission to trade.
import {selectProbeWallets, PROBE_WINDOW_MS} from "./probe-rotation.mjs";
export const ACTIVITY_LOOKBACK_MS=6*60*60*1000;
export const ACTIVITY_ROWS_PER_WALLET=64;
export const MIN_C_DISTINCT_EVENTS=5;
export const MIN_C_BUYS=2;

export function selectActivityAwareProbeWallets(rows,events,windowIndex,maxSlots=2,nowMs=Date.now()){
 if(!Array.isArray(rows)||!Array.isArray(events)||!Number.isInteger(windowIndex)||
  windowIndex<0||!Number.isInteger(maxSlots)||maxSlots<1||!Number.isFinite(nowMs))
  throw new TypeError("INVALID_ACTIVITY_PROBE_INPUT");
 const original=selectProbeWallets(rows,windowIndex,maxSlots);
 const candidates=new Set(rows.filter(x=>x?.enabled!==false&&x?.category==="C").map(x=>String(x.address)));
 const activity=new Map();
 // Treat repeated signatures or provider duplicates as one on-chain observation.
 const signatures=new Map();
 for(const event of events){
  const address=String(event?.wallet||""),signature=String(event?.signature||"");
  const when=Date.parse(String(event?.received_ts||""));
  const side=String(event?.side||"").toUpperCase();
  if(!candidates.has(address)||!signature||!Number.isFinite(when)||
    when>nowMs||nowMs-when>ACTIVITY_LOOKBACK_MS||
    !(side==="BUY"||side==="SELL"))continue;
  if(!signatures.has(address))signatures.set(address,new Set());
  if(signatures.get(address).has(signature))continue;
  signatures.get(address).add(signature);
  const prior=activity.get(address)||{address,events:0,buys:0,last_observed_ms:-Infinity};
  prior.events++;if(side==="BUY")prior.buys++;
  prior.last_observed_ms=Math.max(prior.last_observed_ms,when);
  activity.set(address,prior);
 }
 const eligible=[...activity.values()].filter(x=>x.events>=MIN_C_DISTINCT_EVENTS&&x.buys>=MIN_C_BUYS)
  .sort((a,b)=>b.last_observed_ms-a.last_observed_ms||b.buys-a.buys||b.events-a.events||
    a.address.localeCompare(b.address));
 const priority=eligible[0];
 if(!priority||maxSlots<2||original.counts.selected_C===0){
  return {...original,activity_probe:{mode:"FAIR_ROTATION_NO_RECENT_EVIDENCE",
   eligible_C_count:eligible.length,history_source:"STORED_PULSE_EVENTS",history_lookback_ms:ACTIVITY_LOOKBACK_MS,
   priority_selected:false,last_observed_activity_at:priority?new Date(priority.last_observed_ms).toISOString():null}};
 }
 // 50% of chronological window indexes explore fairly. On the other half,
 // one observation-only C is prioritized. This never changes category B.
 // Divide the index by two so exploratory windows cycle over ALL Cs, not
 // just one parity of an even-length roster.
 const base=selectProbeWallets(rows,Math.floor(windowIndex/2),maxSlots);
 const prioritize=windowIndex%2===0;
 let selected=base.selected;
 if(prioritize){
  const firstC=selected.findIndex(x=>x.category==="C");
  if(firstC>=0 && !selected.some(x=>x.address===priority.address)){
   selected=[...selected];
   selected[firstC]=rows.find(x=>x.address===priority.address&&x.category==="C"&&x.enabled!==false);
  }
 }
 return {...base,selected,
  counts:{...base.counts,selected_total:selected.length},
  rotation_policy:"B_PRIORITY_HALF_C_ACTIVITY_HALF_C_EXPLORATION",
  activity_probe:{mode:prioritize?"HISTORICAL_C_PRIORITY":"FAIR_C_EXPLORATION",
   eligible_C_count:eligible.length,history_source:"STORED_PULSE_EVENTS",
   history_lookback_ms:ACTIVITY_LOOKBACK_MS,priority_selected:prioritize&&selected.some(x=>x.address===priority.address),
   last_observed_activity_at:new Date(priority.last_observed_ms).toISOString()}};
}
