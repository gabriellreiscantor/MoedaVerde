// Foreground-only, supervised research windows. Never starts a background
// task, creates orders, or upgrades category C to B.
export const TARGETED_SERIES_WINDOWS=3;
export const TARGETED_SERIES_WINDOW_MS=30_000;
export const TARGETED_SERIES_GAP_MS=30_000;
export const TARGETED_HISTORY_LIMIT=24;
export const TARGETED_SCAN_MAX_AGE_MS=24*60*60*1000;
export function canContinueTargetedSeries({windows,stopRequested,pageVisible,sameUser,scanValid}){
 if(stopRequested)return {continue:false,reason:"STOP_REQUESTED"};
 if(!pageVisible)return {continue:false,reason:"PAGE_NOT_VISIBLE"};
 if(!sameUser)return {continue:false,reason:"SESSION_CHANGED"};
 if(!scanValid)return {continue:false,reason:"SCAN_EXPIRED_OR_CHANGED"};
 if(!Number.isInteger(windows)||windows<0||windows>=TARGETED_SERIES_WINDOWS)
  return {continue:false,reason:"SERIES_LIMIT_REACHED"};
 return {continue:true,reason:"CONTINUE"};
}
export function isCurrentTargetedScan(scan,expectedId,nowMs=Date.now()){
 const at=Date.parse(String(scan?.created_at||""));
 return typeof expectedId==="string"&&!!expectedId&&scan?.id===expectedId&&
  scan?.status==="complete"&&Number.isFinite(at)&&at<=nowMs&&
  nowMs-at<=TARGETED_SCAN_MAX_AGE_MS;
}
const nonneg=v=>Number.isFinite(Number(v))&&Number(v)>=0;
export function summarizeTargetedHistory(rows,scanId=null){
 if(!Array.isArray(rows))throw new TypeError("TARGETED_HISTORY_INVALID");
 const validRows=[];
 let incomplete=0,otherScan=0;
 const ordered=[...rows].sort((a,b)=>Date.parse(b?.created_at||0)-Date.parse(a?.created_at||0));
 for(const row of ordered){
  const status=row?.provider_status;
  if(status?.probe_mode!=="CANDIDATE_OBSERVE_ONLY")continue;
  const observation=status?.targeted_observation;
  if(scanId&&observation?.scan_id!==scanId){otherScan++;continue;}
  const obs=observation?.observations,p=status?.event_persistence;
  if(!Array.isArray(obs)||!obs.length||!nonneg(p?.captured_count)||
    !nonneg(p?.verified_event_count)||!nonneg(p?.unique_event_count)||
    !nonneg(p?.missing_event_count)||p?.capture_closed_before_persist!==true||
    p?.status!=="VERIFIED_EVENT_ROWS"||
    Number(p.verified_event_count)!==Number(p.unique_event_count)||
    Number(p.missing_event_count)!==0||
    obs.some(o=>!o?.address||o.category!=="C"||
      !nonneg(o.observed_buys)||!nonneg(o.observed_sells)||
      !nonneg(o.observed_events)||!nonneg(o.distinct_mints)||
      o.automatically_promoted!==false||o.execution_proven!==false)||
    observation.approved_for_copy!==false||observation.real_trades!==false){
   incomplete++;continue;
  }
  const ts=Date.parse(String(row.created_at||""));
  if(!Number.isFinite(ts)){incomplete++;continue;}
  validRows.push({created_at:row.created_at,scan_id:observation.scan_id,
    observations:obs.map(o=>({...o})),event_count:Number(p.verified_event_count),
    provider_capture:Number(p.captured_count),has_buys:obs.some(o=>Number(o.observed_buys)>0)});
 }
 const byWallet=new Map();
 for(const row of validRows)for(const o of row.observations){
  const key=o.address;
  const w=byWallet.get(key)||{address:key,windows:0,buy_windows:0,event_windows:0,buys:0,sells:0,
   distinct_mints_max_window:0,first_observed_at:row.created_at,last_observed_at:row.created_at,
   validation:"OBSERVATION_ONLY"};
  w.windows++;
  w.buys+=Number(o.observed_buys);
  w.sells+=Number(o.observed_sells);
  w.buy_windows+=Number(o.observed_buys)>0?1:0;
  w.event_windows+=Number(o.observed_events)>0?1:0;
  w.distinct_mints_max_window=Math.max(w.distinct_mints_max_window,Number(o.distinct_mints));
  if(row.created_at<w.first_observed_at)w.first_observed_at=row.created_at;
  if(row.created_at>w.last_observed_at)w.last_observed_at=row.created_at;
  byWallet.set(key,w);
 }
 return {status:incomplete?"PARTIAL_HISTORY_GAPS":validRows.length?"VERIFIED_WINDOW_HISTORY":"NO_SAMPLED_WINDOWS",
   windows:validRows.length,unverified_windows:incomplete,other_scan_windows:otherScan,
   by_wallet:[...byWallet.values()].sort((a,b)=>b.buys-a.buys||a.address.localeCompare(b.address)),
   history:validRows,approved_for_copy:false,automatic_promotion:false,
   note:"Repeated BUY windows show sampled activity only; no profitability, trade fill or continuous on-chain activity is inferred."};
}
