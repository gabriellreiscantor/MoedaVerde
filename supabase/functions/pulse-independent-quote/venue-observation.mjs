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
  fees_verified:false,slippage_verified:false,transfer_fees_verified:false,
  executable:false,approvedForTrading:false,fillVerified:false,
  costsComplete:false,trade_executed:false,actionable_signal:false};
}
