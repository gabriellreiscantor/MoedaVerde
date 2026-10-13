// Official Pump.fun/PumpSwap on-chain account layouts. Read-only and fail closed.
// This is GROSS constant-product evidence, not fee-inclusive SDK exact quote.
export const PUMP="6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const SWAP="pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
export const SOL="So11111111111111111111111111111111111111112";
export const TOKEN_PROGRAMS=["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
 "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const cd=[23,183,248,55,96,216,172,96],pd=[241,154,109,4,17,177,109,188];
const match=(a,b)=>a?.length===b.length&&a.every((v,i)=>v===b[i]);
const dv=x=>new DataView(x.buffer,x.byteOffset,x.byteLength);
const u64=(x,i)=>dv(x).getBigUint64(i,true);
const addr=(x,i)=>x.slice(i,i+32);
const denied=(code)=>({status:code,executable:false,approvedForTrading:false});
export function classify(owner,data){
 if(!(data instanceof Uint8Array))return "UNRECOGNIZED";
 if(owner===PUMP&&match(data.slice(0,8),cd))return "CURVE_SOL";
 if(owner===SWAP&&match(data.slice(0,8),pd))return "PUMPSWAP_SOL";
 return "UNRECOGNIZED";
}
export function curve(data){
 if(data.length<49||!match(data.slice(0,8),cd))return denied("CURVE_LAYOUT_INVALID");
 // Creator pubkey, mayhem & cashback then optional quoteMint.
 if(data.length>83&&data.length<115)return denied("CURVE_APPENDED_FIELDS_PARTIAL");
 if(data.length>=115&&addr(data,83).some(v=>v!==0))
  return denied("CURVE_NON_SOL_QUOTE_UNSUPPORTED");
 const state={status:"VALID_CURVE_STATE",tokens:u64(data,8),sol:u64(data,16),
  realTokens:u64(data,24),realSol:u64(data,32)};
 if(data[48]!==0||state.realTokens===0n)
  return denied("CURVE_COMPLETE_NO_DIRECT_ROUTE");
 if(state.tokens<=0n||state.sol<=0n)return denied("CURVE_RESERVES_INVALID");
 return state;
}
export function pool(data){
 if(data.length<245||!match(data.slice(0,8),pd))return denied("PUMPSWAP_LAYOUT_INVALID");
 if(data.length>245&&data.length<261)return denied("PUMPSWAP_SIGNED_RESERVE_TRUNCATED");
 const raw=data.length>=261?u64(data,245)|(u64(data,253)<<64n):0n;
 return {status:"VALID_POOL_STATE",index:dv(data).getUint16(9,true),
  creator:addr(data,11),baseMint:addr(data,43),quoteMint:addr(data,75),
  baseVault:addr(data,139),quoteVault:addr(data,171),
  virtualQuote:BigInt.asIntN(128,raw)};
}
export function vault(data,expectedMint,expectedOwner){
 if(data.length<165||!match(addr(data,0),expectedMint)||
  !match(addr(data,32),expectedOwner))return denied("VAULT_MINT_OR_AUTHORITY_MISMATCH");
 return {status:"VALID_VAULT",amount:u64(data,64)};
}
// Pump.fun documented SOL bonding-curve fees: 0.30% creator + 0.95%
// protocol as of 2026-10-08. This is a documentary fee stress assumption,
// NOT a live fee-account read, SDK-verified quote or transaction simulation.
export const CURVE_SOL_DOCUMENTED_FEE_BPS=125n;
const ceilDiv=(n,d)=>(n+d-1n)/d;
export function curveDocumentedFeeStress({curveState,stake}={}){
 if(curveState?.status!=="VALID_CURVE_STATE"||
  typeof stake!=="bigint"||stake<=0n||stake>100000000n)
  return denied("CURVE_FEE_STRESS_INVALID_STATE");
 const b=curveState.tokens,q=curveState.sol;
 if(b<=0n||q<=0n)return denied("CURVE_FEE_STRESS_NO_RESERVES");
 const feeBps=CURVE_SOL_DOCUMENTED_FEE_BPS;
 // Spend budget INCLUDES modeled buy-side fee, unlike gross curve input.
 // Floor to a conservative curve input; fees rounded up for stress only.
 const paidToCurve=stake*10000n/(10000n+feeBps);
 const buyFee=ceilDiv(paidToCurve*feeBps,10000n);
 if(paidToCurve<=0n||paidToCurve+buyFee>stake)
  return denied("CURVE_FEE_STRESS_BUY_BUDGET_INVALID");
 const tokenOut=b*paidToCurve/(q+paidToCurve);
 if(tokenOut<=0n||tokenOut>=b||
   tokenOut>=curveState.realTokens)
  return denied("CURVE_FEE_STRESS_REAL_TOKEN_LIQUIDITY");
 const newB=b-tokenOut,newQ=q+paidToCurve;
 // Immediate reverse swap at same modeled reserve state. No market change.
 const grossSolOut=newQ*tokenOut/(newB+tokenOut);
 if(grossSolOut<=0n||grossSolOut>curveState.realSol+paidToCurve)
  return denied("CURVE_FEE_STRESS_REAL_SOL_LIQUIDITY");
 const sellFee=ceilDiv(grossSolOut*feeBps,10000n);
 const afterFee=grossSolOut-sellFee;
 if(afterFee<=0n)return denied("CURVE_FEE_STRESS_SELL_FEE_EXCEEDS_PROCEEDS");
 return {
  status:"DOCUMENTED_CURVE_FEE_STRESS_ONLY",
  fee_bps_documented:Number(feeBps),source:"PUMP_FEES_2026_10_08",
  assumed_buy_curve_input_lamports:String(paidToCurve),
  assumed_buy_fee_lamports:String(buyFee),
  assumed_buy_tokens_raw:String(tokenOut),
  assumed_sell_gross_lamports:String(grossSolOut),
  assumed_sell_fee_lamports:String(sellFee),
  assumed_sell_net_lamports:String(afterFee),
  assumed_roundtrip_difference_lamports:String(afterFee-stake),
  price_state_assumption:"SAME_RESERVES_AFTER_OWN_BUY_NO_MARKET_CHANGE",
  fee_account_checked:false,sdk_rounding_verified:false,
  slippage_verified:false,priority_fee_verified:false,
  executable:false,approvedForTrading:false,fillVerified:false,
  note:"Documented 1.25% each leg is modeled with integer rounding. Real fee accounts, custom paths, transaction limits, Token-2022 effects, movement between legs and route execution remain unverified."
 };
}
export function gross({venue,stake,curveState,poolState,baseVault,quoteVault}){
 if(typeof stake!=="bigint"||stake<=0n||stake>100000000n)
  return denied("INVALID_STAKE");
 let b,q,available=null,realSol=null;
 if(venue==="CURVE_SOL"&&curveState?.status==="VALID_CURVE_STATE"){
  b=curveState.tokens;q=curveState.sol;available=curveState.realTokens;
  realSol=curveState.realSol;
 }else if(venue==="PUMPSWAP_SOL"&&poolState?.status==="VALID_POOL_STATE"&&
  baseVault?.status==="VALID_VAULT"&&quoteVault?.status==="VALID_VAULT"){
  b=baseVault.amount;q=quoteVault.amount+poolState.virtualQuote;
 }else return denied("ROUTE_ACCOUNT_STATE_UNVERIFIED");
 if(b<=0n||q<=0n)return denied("EFFECTIVE_RESERVES_INVALID");
 // Gross quote ONLY. Dynamic protocol fees, rounding, synthetic migration,
 // token extensions, transaction requirements, min outputs all UNKNOWN.
 const out=b*stake/(q+stake);
 if(out<=0n||out>=b)return denied("GROSS_BUY_UNAVAILABLE");
 if(available!==null&&out>=available)
  return denied("SYNTHETIC_MIGRATION_OR_CURVE_CROSSING_UNSUPPORTED");
 const grossSell=(q+stake)*out/b;
 if(grossSell<=0n||realSol!==null&&grossSell>realSol+stake)
  return denied("GROSS_SELL_RESERVES_INSUFFICIENT");
 return {status:"ONCHAIN_GROSS_MODEL_ONLY",venue,stake_lamports:String(stake),
  base_reserves_raw:String(b),effective_quote_reserves_raw:String(q),
  virtual_quote_reserves_signed_raw:poolState?String(poolState.virtualQuote):null,
  gross_buy_token_raw:String(out),gross_sell_lamports:String(grossSell),
  // For PumpSwap, market-cap-based canonical fees must be read and verified
  // from on-chain fee configuration before we can emit an exact fee quote.
  fee_stress:venue==="CURVE_SOL"?
   curveDocumentedFeeStress({curveState,stake}):null,
  fee_quote_status:venue==="CURVE_SOL"?
   "DOCUMENTED_FEE_STRESS_ONLY_NOT_SDK_VERIFIED":
   "PUMPSWAP_DYNAMIC_FEE_CONFIG_NOT_VERIFIED",
  fees_verified:false,slippage_verified:false,transfer_fees_verified:false,
  executable:false,approvedForTrading:false,fillVerified:false,
  costsComplete:false,trade_executed:false,actionable_signal:false};
}
