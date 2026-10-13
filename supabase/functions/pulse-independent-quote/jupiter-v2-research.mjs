// Independent Jupiter Swap V2 Meta-Aggregator quote-only research adapter.
// No taker: Jupiter returns indicative prices but NO assembled transaction.
// Never use returned requestId, tx, RFQ fields or order in a trade executor.
import {WSOL,validMint,STAKES} from "./quote-guard.mjs";
const routers=new Set(["metis","jupiterz","dflow","okx"]);
export function classifyV2HttpFailure(status){
 if(status===401||status===403)return "V2_PROVIDER_AUTH_DENIED";
 if(status===429)return "V2_PROVIDER_RATE_LIMITED";
 if(status===400||status===404||status===422)return "V2_ROUTE_OR_INPUT_REJECTED";
 if(Number.isInteger(status)&&status>=500&&status<=599)return "V2_PROVIDER_SERVER_ERROR";
 return "V2_HTTP_FAILURE";
}
const uint=x=>typeof x==="string"&&/^[1-9][0-9]*$/.test(x)?BigInt(x):null;
export function makeV2QuoteUrl(inputMint,outputMint,amount){
 if((inputMint!==WSOL&&!validMint(inputMint))||
    (outputMint!==WSOL&&!validMint(outputMint))||
    inputMint===outputMint||uint(amount)===null)return null;
 const u=new URL("https://api.jup.ag/swap/v2/order");
 u.search=new URLSearchParams({inputMint,outputMint,amount}).toString();
 // Deliberately do NOT add taker/payer/receiver: quote-only, no transaction.
 // Default RTSE slippage preserves the API's available router competition.
 return u.toString();
}
export function validateV2Price(x,{inputMint,outputMint,amount}={}){
 const missing={status:"V2_QUOTE_UNVERIFIED",approvedForTrading:false};
 if(!x||typeof x!=="object"||x.error||x.errorCode!=null||
    x.inputMint!==inputMint||x.outputMint!==outputMint||
    x.inAmount!==amount||!routers.has(x.router)||
    x.swapMode!=="ExactIn")return missing;
 const out=uint(x.outAmount),min=uint(x.otherAmountThreshold);
 if(out===null||min===null||min>out)return missing;
 const slip=x.slippageBps;
 if(!Number.isSafeInteger(slip)||slip<0||slip>500)
  return {status:"V2_SLIPPAGE_ABOVE_RESEARCH_LIMIT",approvedForTrading:false};
 // Treat any returned transaction as a transport contract violation for
 // quote-only mode. Do not leak it or treat it as readiness to execute.
 if(x.transaction!==null&&x.transaction!==undefined)
  return {status:"V2_QUOTE_ONLY_CONTRACT_VIOLATION",approvedForTrading:false};
 const feeBps=Number.isSafeInteger(x.feeBps)&&x.feeBps>=0&&x.feeBps<=10000?x.feeBps:null;
 const platform=x.platformFee;
 const platformFeeBps=Number.isSafeInteger(platform?.feeBps)&&
   platform.feeBps>=0&&platform.feeBps<=10000?platform.feeBps:null;
 const platformFeeRaw=(typeof platform?.amount==="string"&&/^[0-9]+$/.test(platform.amount))?
   platform.amount:null;
 const impact=typeof x.priceImpact==="number"&&Number.isFinite(x.priceImpact)?
  x.priceImpact:null;
 return {status:"V2_QUOTE_INDICATIVE",inputMint,outputMint,in_raw:amount,
  out_raw:String(out),min_out_raw:String(min),router:x.router,
  slippage_bps:slip,fee_bps:feeBps,
  fee_mint:typeof x.feeMint==="string"?x.feeMint:null,
  platform_fee_bps:platformFeeBps,platform_fee_raw:platformFeeRaw,
  price_impact_percentage_points:impact,
  // Without a taker: gas, ATA rent and priority fee are NOT wallet-specific.
  transaction_exists:false,executable:false,approvedForTrading:false,
  costsComplete:false,fillVerified:false};
}
export function evaluateV2Roundtrip({mint,stakeSol,buy,sell,sellAtMinBuy,buyAt,sellAt,sellMinBuyAt,sourceBuyReceivedAt}={}){
 const reject=(code)=>({status:code,approvedForTrading:false,fillVerified:false,
  executable:false,trade_executed:false});
 if(!validMint(mint)||!STAKES.includes(stakeSol))
  return reject("V2_INVALID_MINT_OR_STAKE");
 const stake=BigInt(Math.round(stakeSol*1e9)),spend=String(stake);
 const b=validateV2Price(buy,{inputMint:WSOL,outputMint:mint,amount:spend});
 if(b.status!=="V2_QUOTE_INDICATIVE")return reject(b.status);
 const s=validateV2Price(sell,{inputMint:mint,outputMint:WSOL,amount:b.out_raw});
 if(s.status!=="V2_QUOTE_INDICATIVE")return reject(s.status);
 const t1=Date.parse(buyAt||""),t2=Date.parse(sellAt||"");
 if(!Number.isFinite(t1)||!Number.isFinite(t2)||t2<t1||
   t2-t1>10000||Date.now()-t2>10000)
  return reject("V2_QUOTE_PAIR_NOT_COMPARABLE");
 const observed=Date.parse(sourceBuyReceivedAt||"");
 if(!Number.isFinite(observed)||observed>Date.now()+2000)
  return reject("V2_SOURCE_TIMESTAMP_UNTRUSTED");
 let minBuyExit=null,minBuyStatus="NOT_REQUESTED";
 if(sellAtMinBuy){
  const m=validateV2Price(sellAtMinBuy,{inputMint:mint,outputMint:WSOL,
   amount:b.min_out_raw});
  const t3=Date.parse(sellMinBuyAt||"");
  if(m.status==="V2_QUOTE_INDICATIVE"&&Number.isFinite(t3)&&
     t3>=t2&&t3-t1<=10000&&Date.now()-t3<=10000){
   minBuyExit=m;
   minBuyStatus="THIRD_INDICATIVE_EXIT_VALIDATED";
  }else minBuyStatus=m.status==="V2_QUOTE_INDICATIVE"?
   "V2_MIN_BUY_SELL_QUOTE_STALE":m.status;
 }
 const diff=BigInt(s.out_raw)-stake;
 return {
  status:"V2_TWO_INDICATIVE_QUOTES",provider:"JUPITER_SWAP_V2_ORDER_QUOTE_ONLY",
  mint,stake_sol:stakeSol,buy_tokens_raw:b.out_raw,
  buy_min_tokens_raw:b.min_out_raw,sell_sol_raw:s.out_raw,
  sell_min_sol_raw:s.min_out_raw,roundtrip_diff_lamports:String(diff),
  buy_router:b.router,sell_router:s.router,
  buy_fee_bps:b.fee_bps,sell_fee_bps:s.fee_bps,
  buy_fee_mint:b.fee_mint,sell_fee_mint:s.fee_mint,
  buy_platform_fee_bps:b.platform_fee_bps,sell_platform_fee_bps:s.platform_fee_bps,
  buy_platform_fee_raw:b.platform_fee_raw,sell_platform_fee_raw:s.platform_fee_raw,
  min_buy_sell_status:minBuyStatus,
  min_buy_sell_sol_raw:minBuyExit?.out_raw??null,
  min_buy_sell_min_sol_raw:minBuyExit?.min_out_raw??null,
  min_buy_sell_router:minBuyExit?.router??null,
  buy_slippage_bps:b.slippage_bps,sell_slippage_bps:s.slippage_bps,
  quote_gap_ms:t2-t1,quote_span_ms:minBuyExit?
   Date.parse(sellMinBuyAt)-t1:t2-t1,
  buy_at:new Date(t1).toISOString(),sell_at:new Date(t2).toISOString(),
  historical_buy_only:Date.now()-observed>120000,
  source_buy_received_at:new Date(observed).toISOString(),
  router_competition:"METIS_JUPITERZ_DFLOW_OKX_WHERE_AVAILABLE",
  transaction_exists:false,fee_details_partial:true,costsComplete:false,
  fillVerified:false,approvedForTrading:false,trade_executed:false,
  executable:false,actionable_signal:false,
  warning:"Price-only V2 /order quotations without taker. The sell quote assumes hypothetical buy output, not held tokens. Venue swap fees may be reflected in route outputs; Jupiter feeBps is not a blanket venue fee. No wallet-specific gas, priority, ATA/rent, fills or guaranteed future exit."
 };
}
