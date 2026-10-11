// Discovery-only, server-authorized 30-second observation of highest-activity
// candidates from the user's LAST completed scanner. No client wallet input,
// no registry changes, no A/B eligibility, no market orders.
export const TARGETED_CANDIDATE_LIMIT=2;
export const TARGETED_SCAN_MAX_AGE_MS=24*60*60*1000;
const BASE58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function selectTargetedCandidates(scan,candidates,registry,nowMs=Date.now()){
 if(!Array.isArray(candidates)||!Array.isArray(registry)||!Number.isFinite(nowMs))
  throw new TypeError("TARGETED_CANDIDATE_INPUT_INVALID");
 const scanAt=Date.parse(String(scan?.created_at||""));
 if(!scan||scan.status!=="complete"||scan.mode!=="shadow"||
    !Number.isFinite(scanAt)||scanAt>nowMs||
    nowMs-scanAt>TARGETED_SCAN_MAX_AGE_MS)
  return {selected:[],status:"NO_RECENT_COMPLETED_SHADOW_SCAN"};
 const blocked=new Set(registry.map(x=>String(x?.address||"")).filter(Boolean));
 const seen=new Set();
 const eligible=[];
 for(const c of candidates){
  const address=String(c?.address||"");
  const score=Number(c?.activity_score);
  const buySol=Number(c?.buy_sol_total);
  if(!BASE58.test(address)||blocked.has(address)||seen.has(address)||
    !Number.isFinite(score)||score<0||!Number.isFinite(buySol)||buySol<=0||
    Number(c?.buy_count)<1||!["B","C"].includes(String(c?.category_suggestion)))continue;
  seen.add(address);
  eligible.push({...c,address,score,buy_sol_total:buySol});
 }
 eligible.sort((a,b)=>(b.category_suggestion==="B")-(a.category_suggestion==="B")||
   b.score-a.score||b.buy_sol_total-a.buy_sol_total||
   a.address.localeCompare(b.address));
 const selected=eligible.slice(0,TARGETED_CANDIDATE_LIMIT).map(x=>({
   address:x.address,alias:"scanner · "+x.address.slice(0,4)+"…"+x.address.slice(-4),
   category:"C",enabled:true,stake_multiplier:1,
   probe_source:"TARGETED_SCANNER_C_OBSERVE_ONLY",
   scanner_activity_score:x.score,scanner_suggestion:x.category_suggestion,
   scanner_buy_sol_total:x.buy_sol_total,scanner_id:String(scan.id||"")
 }));
 return {selected,status:selected.length?"OBSERVE_ONLY_READY":"NO_ELIGIBLE_NEW_CANDIDATES",
   scan_id:String(scan.id||""),scan_at:scan.created_at,
   excluded_registry_count:candidates.length-eligible.length,
   eligible_count:eligible.length,automatically_promoted:false,
   B_eligible_count:0};
}
export function summarizeTargetedObservation(selected,events){
 if(!Array.isArray(selected)||!Array.isArray(events))throw new TypeError("TARGETED_EVIDENCE_INVALID");
 return selected.map(x=>{
  const seen=new Set();
  const sample=events.filter(e=>{
   if(e.wallet!==x.address)return false;
   const key=String(e.provider||"")+"|"+String(e.signature||"");
   if(seen.has(key))return false;
   seen.add(key);return true;
  });
  return {address:x.address,category:"C",probe_source:"TARGETED_SCANNER_C_OBSERVE_ONLY",
   scanner_activity_score:Number(x.scanner_activity_score)||0,
   scanner_suggestion:String(x.scanner_suggestion||"C"),
   observed_events:sample.length,observed_buys:sample.filter(e=>e.side==="BUY").length,
   observed_sells:sample.filter(e=>e.side==="SELL").length,
   distinct_mints:new Set(sample.map(e=>e.mint).filter(Boolean)).size,
   evidence_scope:"30_SECOND_SUBSCRIBED_ACCOUNT_SAMPLE",
   automatically_promoted:false,execution_proven:false};
 });
}
