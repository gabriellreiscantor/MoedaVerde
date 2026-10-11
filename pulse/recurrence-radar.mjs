// Read-only scanner recurrence research, never an entry or wallet-promotion gate.
// Count DISTINCT completed scans and space observations in time; two BUYs in
// one 30-second scan do not establish recurrence. B-looking volume is not edge.
export const RADAR_SCAN_LIMIT=20;
export const RADAR_CANDIDATE_ROWS_LIMIT=RADAR_SCAN_LIMIT*20+1;
export const RADAR_INDEPENDENCE_GAP_MS=5*60*1000;
export const RADAR_VISIBLE_ROWS=10;
const BASE58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const nonneg=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))&&Number(v)>=0;
const date=v=>{const t=Date.parse(String(v||""));return Number.isFinite(t)?t:null;};
const fail=(reason,scans=0)=>({status:"INCOMPLETE_SOURCE",reason,scans_checked:scans,
  wallets_found:null,independently_repeated:null,recurring_multi_mint:null,
  ranked:[],read_only:true,approved_for_B_promotion:false,approved_for_execution:false,
  scope:"LAST_20_COMPLETED_SHADOW_SCANS"});
export function buildRecurrenceRadar(scans,candidates,registry,nowMs=Date.now()){
 if(![scans,candidates,registry].every(Array.isArray)||!Number.isFinite(nowMs))
  throw new TypeError("RADAR_INVALID_INPUT");
 if(scans.length>RADAR_SCAN_LIMIT)return fail("SCAN_LIMIT_EXCEEDED");
 if(candidates.length>=RADAR_CANDIDATE_ROWS_LIMIT)return fail("CANDIDATE_RESULT_CAPPED",scans.length);
 const scanMap=new Map(),seen=new Set();
 for(const scan of scans){
  const id=String(scan?.id||""),t=date(scan?.created_at);
  if(!id||scanMap.has(id)||t===null||t>nowMs||
    scan?.status!=="complete"||scan?.mode!=="shadow"||
    !Number.isInteger(Number(scan?.candidate_count))||
    Number(scan.candidate_count)<0||Number(scan.candidate_count)>20)
   return fail("UNTRUSTED_SCAN_CATALOG",scans.length);
  scanMap.set(id,{id,time:t,expected:Number(scan.candidate_count)});
 }
 if(!scanMap.size)return {status:"NO_COMPLETED_SCANS",reason:null,scans_checked:0,
  wallets_found:0,independently_repeated:0,recurring_multi_mint:0,ranked:[],
  read_only:true,approved_for_B_promotion:false,approved_for_execution:false,
  scope:"LAST_20_COMPLETED_SHADOW_SCANS"};
 const perScan=new Map([...scanMap.keys()].map(x=>[x,0]));
 const byWallet=new Map();
 const registryMap=new Map(registry.filter(w=>typeof w?.address==="string")
   .map(w=>[w.address,w]));
 for(const c of candidates){
  const address=String(c?.address||""),id=String(c?.scan_id||"");
  const lookup=scanMap.get(id),rowKey=id+"|"+address;
  if(!lookup||!BASE58.test(address)||seen.has(rowKey)||
    !nonneg(c?.buy_count)||Number(c.buy_count)<1||
    !nonneg(c?.buy_sol_total)||!Array.isArray(c?.raw_summary?.mints)||
    !c.raw_summary.mints.length||
    !c.raw_summary.mints.every(m=>typeof m==="string"&&BASE58.test(m))||
    !nonneg(c?.unique_mints)||Number(c.unique_mints)!==new Set(c.raw_summary.mints).size)
    return fail("INCONSISTENT_CANDIDATE_EVIDENCE",scans.length);
  seen.add(rowKey);perScan.set(id,perScan.get(id)+1);
  if(!byWallet.has(address))byWallet.set(address,[]);
  byWallet.get(address).push({scan_id:id,scan_time:lookup.time,
   buy_count:Number(c.buy_count),sol:Number(c.buy_sol_total),
   mints:[...new Set(c.raw_summary.mints)]});
 }
 for(const [id,scan]of scanMap)
  if(perScan.get(id)!==scan.expected)
   return fail("MISSING_CANDIDATE_ROWS",scans.length);
 const ranked=[...byWallet.entries()].map(([address,items])=>{
  items.sort((a,b)=>a.scan_time-b.scan_time);
  let lastIndependent=-Infinity,independent=0;
  const mints=new Set(),days=new Set();let buys=0,sol=0;
  for(const x of items){
   if(x.scan_time-lastIndependent>=RADAR_INDEPENDENCE_GAP_MS){
    independent++;lastIndependent=x.scan_time;
   }
   days.add(new Date(x.scan_time).toISOString().slice(0,10));
   x.mints.forEach(m=>mints.add(m));buys+=x.buy_count;sol+=x.sol;
  }
  const windowSpanMs=items.at(-1).scan_time-items[0].scan_time;
  const stage=independent>=2&&mints.size>=2?"RECURRING_MULTI_TOKEN":
    independent>=2?"RECURRING_SAME_TOKEN":
    items.length>=2?"REPEAT_TOO_CLOSE":"ONE_SCAN_ONLY";
  const r=registryMap.get(address);
  return {address,scans_seen:items.length,independent_scans:independent,
   days_utc:days.size,distinct_mints:mints.size,
   buys,sol:Number(sol.toFixed(6)),first_scan_at:new Date(items[0].scan_time).toISOString(),
   last_scan_at:new Date(items.at(-1).scan_time).toISOString(),
   scan_span_minutes:Number((windowSpanMs/60000).toFixed(1)),
   scan_timestamps:items.map(x=>new Date(x.scan_time).toISOString()),
   status:stage,registry_category:r?.category||null,
   already_registered:Boolean(r),read_only:true,approved_for_copy:false,
   automatically_promoted:false};
 }).sort((a,b)=>
  b.independent_scans-a.independent_scans||
  b.days_utc-a.days_utc||
  b.distinct_mints-a.distinct_mints||
  b.scans_seen-a.scans_seen||
  Date.parse(b.last_scan_at)-Date.parse(a.last_scan_at)||
  b.buys-a.buys||a.address.localeCompare(b.address));
 return {status:"VERIFIED_BOUNDED_RADAR",reason:null,scans_checked:scanMap.size,
  wallets_found:ranked.length,independently_repeated:ranked.filter(x=>x.independent_scans>=2).length,
  recurring_multi_mint:ranked.filter(x=>x.status==="RECURRING_MULTI_TOKEN").length,
  ranked:ranked.slice(0,RADAR_VISIBLE_ROWS),read_only:true,
  approved_for_B_promotion:false,approved_for_execution:false,
  scope:"LAST_20_COMPLETED_SHADOW_SCANS",
  note:"Rows describe scanner observations only. A scan does not prove unobserved activity, profitability, latency, or execution."};
}
