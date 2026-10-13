// Cold-path PumpSwap SOL observational model. Never a transaction quote,
// fill, executable sell price, provider quote, or evidence of future P/L.
// Event reserves may be POST-TRADE; independent RPC/account confirmation absent.
// References: pump-fun/pump-public-docs NEGATIVE_VIRTUAL_QUOTE_RESERVES.md,
// VIRTUAL_QUOTE_RESERVES_FEE_ADJUSTMENT.md and pump.fun/docs/fees.
// Raw integer amounts are BigInt; virtual quote may be signed (i128).
export const PUMPSWAP_QUOTE_LAB_VERSION="PUMPSWAP_OBSERVED_RESERVE_STRESS_V1";
export const PUMPSWAP_QUOTE_SAMPLE_LIMIT=90;
export const PUMPSWAP_QUOTE_STAKES_SOL=Object.freeze([0.01,0.05,0.1]);
export const PUMPSWAP_STRESS_FEE_BPS=125; // HYPOTHETICAL per buy, not verified fee for pool!
const WSOL="So11111111111111111111111111111111111111112";
function integer(v,signed=false){
 if(typeof v==="number"){
  if(!Number.isSafeInteger(v))return null;
  v=String(v);
 }
 if(typeof v!=="string"||!new RegExp(signed?"^-?(0|[1-9][0-9]*)$":"^(0|[1-9][0-9]*)$").test(v))
  return null;
 try{return BigInt(v)}catch{return null}
}
function uiRaw(v,decimals){
 if(v===null||v===undefined)return null;
 const s=String(v),m=s.match(/^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/);
 if(!m||m[2]?.length>decimals)return null;
 try{return BigInt(m[1])*10n**BigInt(decimals)+BigInt((m[2]||"").padEnd(decimals,"0")||"0")}catch{return null}
}
function toUi(v,decimals){
 const scale=10n**BigInt(decimals),whole=v/scale,decimal=String(v%scale).padStart(decimals,"0").replace(/0+$/,"");
 return String(whole)+(decimal?"."+decimal:"");
}
const reject=(reason,pool)=>({status:"REJECTED_SOURCE",reason,pool:pool||null});
export function modelPumpSwapObservedPool(row,{stakes=PUMPSWAP_QUOTE_STAKES_SOL,feeStressBps=PUMPSWAP_STRESS_FEE_BPS}={}){
 const r=row?.raw_metadata,pool=String(row?.pool||"");
 if(!r||typeof r!=="object"||Array.isArray(r)||String(r.source).toLowerCase()!=="pumpswap")
  return reject("NOT_PUMPSWAP_SOURCE",pool);
 if(!pool||String(r.pool||"")!==pool||!row.mint||String(r.baseMint||"")!==row.mint)
  return reject("POOL_OR_MINT_MISMATCH",pool);
 if(r.quoteMint!==WSOL||Number(r.quoteTokenDecimals)!==9)
  return reject("OTHER_QUOTE_UNSUPPORTED",pool);
 if(r.isCanonicalPool!==true)return reject("CANONICAL_POOL_NOT_VERIFIED",pool);
 if(r.baseTokenDecimals!=null&&Number(r.baseTokenDecimals)!==6||
    r.tokenDecimals!=null&&Number(r.tokenDecimals)!==6)
  return reject("UNSUPPORTED_BASE_DECIMALS",pool);
 const b=integer(r.poolBaseReserves),q=integer(r.poolQuoteReserves),
  v=integer(r.virtualQuoteReserves,true),e=integer(r.poolEffectiveQuoteReserves);
 if(b===null||q===null||v===null||e===null||b<=0n||q<0n||e<=0n)
  return reject("MISSING_OR_INVALID_RAW_RESERVES",pool);
 if(q+v!==e)return reject("EFFECTIVE_QUOTE_RESERVE_MISMATCH",pool);
 if(uiRaw(r.poolBaseReservesUi,6)!==b||
    uiRaw(r.poolQuoteReservesUi,9)!==q||
    uiRaw(r.poolEffectiveQuoteReservesUi,9)!==e)
  return reject("RAW_UI_UNITS_MISMATCH",pool);
 if(!Number.isInteger(feeStressBps)||feeStressBps<0||feeStressBps>=10000)
  return reject("BAD_HYPOTHETICAL_FEE",pool);
 const ts=Date.parse(String(row.received_ts||""));
 if(!Number.isFinite(ts))return reject("INVALID_RECEIPT_TIMESTAMP",pool);
 const scenarios=stakes.map(stakeSol=>{
  if(!Number.isFinite(stakeSol)||stakeSol<=0||stakeSol>10)
   return {stake_sol:stakeSol,status:"INVALID_STAKE",tokens_ui:null};
  const inLamports=BigInt(Math.round(stakeSol*1e9));
  // Independent liquidity guard. Large orders are NOT admitted merely
  // because the AMM formula returns a positive mathematical result.
  if(inLamports*10n>e)return {stake_sol:stakeSol,status:"STAKE_OVER_TEN_PERCENT_OF_EFFECTIVE_QUOTE",tokens_ui:null};
  const assumedFee=(inLamports*BigInt(feeStressBps)+9999n)/10000n;
  const swapIn=inLamports-assumedFee;
  const out=b*swapIn/(e+swapIn);
  if(out<=0n||out>=b)return {stake_sol:stakeSol,status:"INSUFFICIENT_MODELED_TOKENS",tokens_ui:null};
  const ratio=(Number(inLamports)/Number(out))/(Number(e)/Number(b));
  if(!Number.isFinite(ratio)||ratio<=0)return {stake_sol:stakeSol,status:"INVALID_PRICE_RATIO",tokens_ui:null};
  return {stake_sol:stakeSol,status:"OBSERVED_POOL_MATH_STRESS_ONLY",
   tokens_ui:toUi(out,6),entry_cost_vs_spot_pct:(ratio-1)*100,
   assumed_fee_sol:toUi(assumedFee,9)};
 });
 return {status:"OBSERVED_POOL_MODEL_ONLY",pool,mint:row.mint,
  received_ts:new Date(ts).toISOString(),virtual_quote_reserves_raw:String(v),
  effective_quote_reserves_sol:toUi(e,9),
  quote_mint:WSOL,base_decimals_assumed:6,
  fee_stress_bps:feeStressBps,
  scenarios,executable:false,independent_arrival_quote:false,
  verified_sell_route:false,observed_after_external_trade:true};
}
export function buildPumpSwapQuoteLab(rows){
 if(!Array.isArray(rows)||rows.length>PUMPSWAP_QUOTE_SAMPLE_LIMIT)
  return {status:"DATA_UNAVAILABLE",samples:[],total:0};
 const seen=new Set(),samples=[],reasons={};
 for(const row of rows){
  const pool=String(row?.pool||row?.raw_metadata?.pool||"");
  if(pool&&seen.has(pool))continue;
  if(pool)seen.add(pool);
  const result=modelPumpSwapObservedPool(row);
  if(result.status==="REJECTED_SOURCE")reasons[result.reason]=(reasons[result.reason]||0)+1;
  samples.push(result);
 }
 return {status:"RESEARCH_ONLY",version:PUMPSWAP_QUOTE_LAB_VERSION,
  total:rows.length,distinct_pools:seen.size,
  supported:samples.filter(x=>x.status==="OBSERVED_POOL_MODEL_ONLY").length,
  rejected:samples.filter(x=>x.status!=="OBSERVED_POOL_MODEL_ONLY").length,
  reasons,samples:samples.slice(0,12),
  cost_completeness:"PARTIAL",profit_measured:false,orders_sent:false,
  note:"PumpDev post-trade reserve snapshots, NOT independent arrival quotes or on-chain verified executable orders. Signed virtual quote included. 125 bps buy fee is a stress assumption; sell fee, priority, Jito, rent, slippage, on-chain fill, and current pool state remain unverified."};
}
