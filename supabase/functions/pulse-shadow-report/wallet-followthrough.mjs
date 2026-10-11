// READ-ONLY observational markout research for discovered recurring wallets.
// This is NOT copy-trading P/L, executable entry/exit, or a promotion gate.
// Post-BUY ratios use later observed trades by THE SAME wallet; market tape is
// incomplete and received_ts is not chain source time.
export const FOLLOWTHROUGH_MAX_WALLETS=2;
export const FOLLOWTHROUGH_PAGE_SIZE=1000;
export const FOLLOWTHROUGH_MAX_ROWS=4000;
export const FOLLOWTHROUGH_MIN_DELAY_MS=5000;
export const FOLLOWTHROUGH_MAX_DELAY_MS=60000;
const WSOL="So11111111111111111111111111111111111111112";
const BASE58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const finitePositive=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0;
const percentile=(data,p)=>{
 if(!data.length)return null;
 const a=[...data].sort((x,y)=>x-y),i=(a.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);
 return Number((a[lo]+(a[hi]-a[lo])*(i-lo)).toFixed(3));
};
export function researchCandidateWallets(rows,registered=[]){
 if(!Array.isArray(rows)||!Array.isArray(registered))throw new TypeError("RESEARCH_CANDIDATES_INVALID");
 const locked=new Set(registered.filter(x=>x?.category==="BLOCKED").map(x=>String(x.address)));
 const seen=new Set();
 return rows.filter(x=>{
   const address=String(x?.address||"");
   if(!BASE58.test(address)||seen.has(address)||locked.has(address)||
     !Number.isInteger(Number(x.scan_count))||Number(x.scan_count)<2||
     !Number.isInteger(Number(x.distinct_mints))||Number(x.distinct_mints)<2)return false;
   seen.add(address);return true;
  }).sort((a,b)=>Number(b.scan_count)-Number(a.scan_count)||
    Number(b.distinct_mints)-Number(a.distinct_mints)||
    String(a.address).localeCompare(String(b.address)))
  .slice(0,FOLLOWTHROUGH_MAX_WALLETS).map(x=>({
    address:String(x.address),scans:Number(x.scan_count),scanner_distinct_mints:Number(x.distinct_mints)
  }));
}
// Only verified pumpdev WSOL virtual reserve fields. Do NOT interpret PumpSwap,
// stablecoin quotes, absent or inconsistent reserve aliases as SOL curve price.
export function observedWsolCurveRatio(row){
 const raw=row?.raw_metadata;
 if(row?.provider!=="pumpdev"||!raw||typeof raw!=="object"||Array.isArray(raw))
   return null;
 if(raw.quoteMint!==WSOL||Number(raw.quoteTokenDecimals)!==9||
    raw.poolBaseReserves!==undefined||raw.poolQuoteReserves!==undefined||
    String(raw.source||"").toLowerCase().includes("pumpswap"))
   return null;
 const vSol=raw.vSolInBondingCurve ?? raw.vQuoteInBondingCurve;
 if(!finitePositive(vSol)||!finitePositive(raw.vTokensInBondingCurve))return null;
 if(raw.vSolInBondingCurve!=null&&raw.vQuoteInBondingCurve!=null&&
    Number(raw.vSolInBondingCurve)!==Number(raw.vQuoteInBondingCurve))return null;
 const ratio=Number(vSol)/Number(raw.vTokensInBondingCurve);
 return Number.isFinite(ratio)&&ratio>0?ratio:null;
}
export function auditWalletFollowthroughRows(rows,address){
 if(!Array.isArray(rows)||!BASE58.test(String(address||"")))
  throw new TypeError("FOLLOWTHROUGH_ROWS_INVALID");
 const unique=new Map();
 for(const r of rows){
  const stamp=Date.parse(String(r?.received_ts||""));
  if(r?.wallet!==address||r?.provider!=="pumpdev"||!BASE58.test(String(r?.mint||""))||
     !["BUY","SELL"].includes(String(r?.side))||
     typeof r.signature!=="string"||!r.signature.trim()||!Number.isFinite(stamp))
   return {status:"INVALID_PERSISTED_FEED_ROW",sampled_events:null,
    valid_buy_quotes:null,paired_quotes:null,markout_p50_pct:null,markout_p10_pct:null,
    proof_of_edge:false};
  if(!unique.has(r.signature))
    unique.set(r.signature,{...r,at:stamp,price:observedWsolCurveRatio(r)});
 }
 const rowsOrdered=[...unique.values()].sort((a,b)=>a.at-b.at||a.signature.localeCompare(b.signature));
 const byMint=new Map();
 for(const row of rowsOrdered){
  if(!byMint.has(row.mint))byMint.set(row.mint,[]);
  byMint.get(row.mint).push(row);
 }
 const results=[],pairedMints=new Set();
 let buys=0,validBuyQuotes=0,unpaired=0,invalidBuyQuotes=0;
 for(const row of rowsOrdered){
  if(row.side!=="BUY")continue;
  buys++;
  if(row.price==null){invalidBuyQuotes++;continue;}
  validBuyQuotes++;
  const sameMint=byMint.get(row.mint)||[];
  const earliest=row.at+FOLLOWTHROUGH_MIN_DELAY_MS;
  const latest=row.at+FOLLOWTHROUGH_MAX_DELAY_MS;
  let low=0,high=sameMint.length;
  while(low<high){const m=(low+high)>>>1;if(sameMint[m].at<earliest)low=m+1;else high=m;}
  let match=null;
  while(low<sameMint.length&&sameMint[low].at<=latest){
   if(sameMint[low].price!=null){match=sameMint[low];break;}
   low++;
  }
  if(!match){unpaired++;continue;}
  const change=(match.price/row.price-1)*100;
  if(!Number.isFinite(change)){unpaired++;continue;}
  results.push(change);pairedMints.add(row.mint);
 }
 return {status:rowsOrdered.length?"SAME_WALLET_QUOTE_MARKOUT_SAMPLE":"NO_PERSISTED_WALLET_FEED",
  sampled_events:rowsOrdered.length,buy_events:buys,valid_buy_quotes:validBuyQuotes,
  invalid_buy_quotes:invalidBuyQuotes,unpaired_valid_buys:unpaired,
  paired_quotes:results.length,paired_mints:pairedMints.size,
  markout_p50_pct:percentile(results,0.5),markout_p10_pct:percentile(results,0.1),
  positive_markout_count:results.filter(x=>x>0).length,
  sample_method:"SAME_WALLET_POST_BUY_RESERVE_RATIO_5_TO_60S",
  observation_time:"RECEIVED_TS_NOT_SOURCE_CHAIN_TS",
  selection_bias:"ONLY_LATER_SAME_WALLET_EVENTS_ON_SAME_TOKEN",
  complete_market_tape:false,costs_verified:false,entry_fill_verified:false,
  net_pnl_sol:null,proof_of_edge:false};
}
const unavailable=(address,reason)=>({address,status:reason,paired_quotes:null,
 markout_p50_pct:null,net_pnl_sol:null,proof_of_edge:false});
export async function fetchWalletFollowthrough({url,access,userId,candidates,registry=[],request=fetch}){
 if(!url||!access||!userId||!Array.isArray(candidates)||typeof request!=="function")
  throw new TypeError("FOLLOWTHROUGH_CONFIG_INVALID");
 const chosen=researchCandidateWallets(candidates,registry);
 if(!chosen.length)return {status:"NO_RECURRING_CANDIDATES",wallets:[],sample_source:"AUTHENTICATED_RLS_PULSE_EVENTS",
  proof_of_edge:false,trade_execution_enabled:false};
 const summaries=await Promise.all(chosen.map(async c=>{
  const all=[];
  try{
   for(let offset=0;offset<=FOLLOWTHROUGH_MAX_ROWS;offset+=FOLLOWTHROUGH_PAGE_SIZE){
    const limit=Math.min(FOLLOWTHROUGH_PAGE_SIZE,FOLLOWTHROUGH_MAX_ROWS+1-offset);
    const params=new URLSearchParams({
      select:"provider,signature,wallet,mint,side,received_ts,raw_metadata",
      user_id:"eq."+userId,wallet:"eq."+c.address,provider:"eq.pumpdev",
      order:"received_ts.asc,signature.asc",limit:String(limit),offset:String(offset)
    });
    const response=await request(url+"/rest/v1/pulse_events?"+params,access);
    if(!response.ok)return {...c,...unavailable(c.address,"EVENT_QUERY_HTTP_"+response.status)};
    const page=await response.json();
    if(!Array.isArray(page)||page.length>limit)
     return {...c,...unavailable(c.address,"INVALID_EVENT_RESPONSE")};
    all.push(...page);
    if(all.length>FOLLOWTHROUGH_MAX_ROWS)
     return {...c,...unavailable(c.address,"EVENT_ROW_CAP_REACHED")};
    if(page.length<limit)break;
   }
   return {...c,...auditWalletFollowthroughRows(all,c.address)};
  }catch{return {...c,...unavailable(c.address,"EVENT_QUERY_UNAVAILABLE")};}
 }));
 const fullyQueried=summaries.every(x=>x.status==="SAME_WALLET_QUOTE_MARKOUT_SAMPLE"||
   x.status==="NO_PERSISTED_WALLET_FEED");
 return {status:fullyQueried?"RESEARCH_NOT_PROFIT_PROOF":"PARTIAL_RESEARCH_UNAVAILABLE",
  wallets:summaries,sample_source:"AUTHENTICATED_RLS_PULSE_EVENTS",
  count:chosen.length,limited_to_recurring_candidates:true,
  max_rows_per_wallet:FOLLOWTHROUGH_MAX_ROWS,quote_min_delay_ms:FOLLOWTHROUGH_MIN_DELAY_MS,
  quote_max_delay_ms:FOLLOWTHROUGH_MAX_DELAY_MS,
  proof_of_edge:false,trade_execution_enabled:false,automatic_B_promotion:false,
  blockers:["NOT_A_CONTINUOUS_MARKET_PRICE_TAPE","SAME_WALLET_FOLLOWUP_SELECTION_BIAS",
   "RECEIVED_TIME_NOT_CHAIN_SOURCE_TIME","NO_VERIFIED_COPY_EXECUTION",
   "NO_FULL_EXECUTION_COSTS","NO_INDEPENDENT_OUT_OF_SAMPLE_PROFIT_TEST"],
  note:"Post-buy SOL reserve ratios are observed from later SAME-WALLET trade messages. Percentiles are descriptive quote movement on a selected subset, NOT profit, tradeable returns, real fills, full market prices, or proof of copyability."};
}
