// Cold-path only: sample coverage != blockchain-wide activity.
const date=s=>{const x=Date.parse(String(s||""));return Number.isFinite(x)?x:null};
export function auditWalletSamples({wallets,events,windows,candidates,scans,now,available={}}){
 if(![wallets,events,windows,candidates,scans].every(Array.isArray))throw new TypeError("expected arrays");
 if(["wallets","events","windows","candidates","scans"].some(k=>available[k]===false))
   return {status:"DATA_UNAVAILABLE"};
 const ref=date(now);if(ref===null)throw new RangeError("invalid now");
 const latest=windows.filter(x=>date(x?.created_at)!==null&&date(x.created_at)<=ref&&ref-date(x.created_at)<36*3600000)
   .sort((a,b)=>date(b.created_at)-date(a.created_at)).slice(0,6);
 const result=wallets.filter(w=>w?.enabled&&["B","C"].includes(w?.category)).map(w=>{
   const selected=latest.filter(x=>x?.provider_status?.monitored_wallets?.includes?.(w.address));
   const windowEvents=events.filter(e=>e.wallet===w.address&&selected.some(win=>{
     const end=date(win.created_at),at=date(e.received_ts),duration=Number(win.duration_ms)||30000;
     return at!==null&&at>=end-duration-2000&&at<=end+2000;
   }));
   const unique=[...new Map(windowEvents.map(e=>[String(e.provider)+"|"+String(e.signature)+"|"+String(e.side),e])).values()];
   const buys=unique.filter(e=>e.side==="BUY").length,sells=unique.filter(e=>e.side==="SELL").length;
   return {address:w.address,category:w.category,selected_windows:selected.length,buy_events:buys,sell_events:sells,
     label:!selected.length?"NOT_SAMPLED":buys?"BUY_SEEN":sells?"SELL_ONLY":"NO_EVENTS_SEEN",
     can_pass:w.category==="B"};
 });
 const lastScan=scans.map(s=>date(s.created_at)).filter(x=>x!==null).sort((a,b)=>b-a)[0]??null;
 const suggestions=candidates.filter(x=>x?.address).map(x=>({
   address:x.address,scan_count:Number(x.scan_count||0),distinct_mints:Number(x.distinct_mints||0),
   last_seen_at:x.last_seen_at||null,
   registered:wallets.some(w=>w.address===x.address&&w.enabled),
   manual_review_only:true,
   evidence_status:date(x.last_seen_at)===null||ref-date(x.last_seen_at)>86400000?"STALE":
    Number(x.scan_count)>=3&&Number(x.distinct_mints)>=2?"REVIEW_ONLY":"INSUFFICIENT_SCANS"
 })).sort((a,b)=>a.evidence_status.localeCompare(b.evidence_status)).slice(0,12);
 const b=result.filter(w=>w.category==="B");
 return {status:"SHADOW_SAMPLED_WALLET_ACTIVITY",windows:latest.length,
   from:latest.length?new Date(date(latest.at(-1).created_at)-(Number(latest.at(-1).duration_ms)||30000)).toISOString():null,
   until:latest[0]?.created_at||null,
   b_wallets:b.length,b_buys:b.reduce((n,x)=>n+x.buy_events,0),wallets:result,
   scanner_age_hours:lastScan===null?null:Math.max(0,(ref-lastScan)/3600000),
   scanner_stale:lastScan===null||ref-lastScan>86400000,
   suggestions,discovery_rows:candidates.length,automatically_promoted_to_B:false,
   note:"No BUY in sampled windows is not proof of inactivity on-chain. No promotion to B."};
}
