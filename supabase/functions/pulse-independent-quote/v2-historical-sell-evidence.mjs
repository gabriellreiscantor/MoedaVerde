// Independently observe HISTORICAL Solana transactions linked to
// authenticated, RLS-scoped pumpdev SELL events. Never builds an order,
// simulates a new sell or claims a Jupiter V2 executable exit.
export const HISTORICAL_SELL_EVIDENCE_VERSION="SOLANA_HISTORICAL_SELL_RPC_V2";
const id=x=>typeof x==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(x);
const amount=x=>typeof x==="string"&&/^(0|[1-9][0-9]*)$/.test(x)&&x.length<=36?BigInt(x):null;
const unverified=code=>({status:code,chain_fee_paid_lamports:null,
 wallet_signed:false,token_decrease_proved:false,successful_sell_observed:false,
 approvedForTrading:false,executable:false,trade_executed_by_moedaverde:false});
export function auditHistoricalSellReceipt(event,receipt){
 if(!event||!id(event.signature)||!id(event.wallet)||!id(event.mint)||
  event.side!=="SELL"||event.provider!=="pumpdev")
  return unverified("SELL_SOURCE_INVALID");
 if(receipt===null)return unverified("HISTORICAL_TRANSACTION_NOT_AVAILABLE");
 const tx=receipt?.result??receipt;
 if(!tx||typeof tx!=="object"||!Number.isSafeInteger(tx.slot)||
  tx.slot<=0||!tx.transaction||!tx.meta)
  return unverified("HISTORICAL_RPC_RECEIPT_INVALID");
 if(tx.transaction.signatures?.[0]!==event.signature)
  return unverified("HISTORICAL_SIGNATURE_MISMATCH");
 const keys=tx.transaction.message?.accountKeys;
 if(!Array.isArray(keys)||keys.length===0||keys.length>256)
  return unverified("HISTORICAL_RPC_SIGNERS_UNVERIFIED");
 const signer=keys.some(x=>x&&typeof x==="object"&&
  x.pubkey===event.wallet&&x.signer===true);
 if(!signer)return unverified("OBSERVED_WALLET_NOT_CONFIRMED_SIGNER");
 if(tx.meta.err!==null)return unverified("HISTORICAL_TX_FAILED_OR_UNVERIFIED");
 const fee=tx.meta.fee;
 if(!Number.isSafeInteger(fee)||fee<0||fee>100000000)
  return unverified("HISTORICAL_CHAIN_FEE_INVALID");
 const pre=tx.meta.preTokenBalances,post=tx.meta.postTokenBalances;
 let changed=false,matched=0,coverage="TOKEN_BALANCE_DATA_MISSING";
 if(Array.isArray(pre)&&Array.isArray(post)){
  const before=new Map(),after=new Map();
  let invalid=false;
  for(const [items,dst] of [[pre,before],[post,after]]){
   const seen=new Set();
   for(const b of items){
    // Unknown owner for this mint cannot be silently discarded.
    if(b?.mint!==event.mint)continue;
    if(typeof b.owner!=="string"||!b.owner){invalid=true;continue;}
    if(!Number.isSafeInteger(b.accountIndex)||b.accountIndex<0||
       b.accountIndex>=keys.length||seen.has(b.accountIndex)){
     invalid=true;continue;
    }
    seen.add(b.accountIndex);
    if(b.owner!==event.wallet)continue;
    const raw=amount(b.uiTokenAmount?.amount);
    if(raw===null){invalid=true;continue;}
    dst.set(b.accountIndex,raw);
   }
  }
  const complete=!invalid&&before.size>0&&before.size===after.size&&
   [...before.keys()].every(index=>after.has(index));
  coverage=invalid?"TOKEN_BALANCE_DATA_INVALID":
   complete?"COMPLETE_MATCHED_OWNER_ACCOUNTS":"TOKEN_BALANCE_COVERAGE_INCOMPLETE";
  // New/closed/missing accounts remain UNKNOWN. Never compute a debit
  // from only the intersection: a new receiving account can hide a credit.
  if(complete){
   let net=0n;
   for(const [index,balance] of before){matched++;net+=balance-after.get(index);}
   changed=net>0n;
  }
 }
 const payer=keys[0]?.pubkey===event.wallet;
 return {status:changed?"CONFIRMED_HISTORICAL_TOKEN_DECREASE":
   "CONFIRMED_HISTORICAL_TX_SELL_AMOUNT_UNVERIFIED",
  historical_source:"PUMPDEV_EVENT_CONFIRMED_SOLANA_RPC",
  chain_fee_paid_lamports:String(fee),
  transaction_success_on_chain:true,wallet_signed:true,
  wallet_pays_transaction_fee:payer,
  token_decrease_proved:changed,
  matched_owner_token_accounts:matched,
  token_balance_coverage:coverage,
  swap_consideration_verified:false,
  compute_units_consumed:Number.isSafeInteger(tx.meta.computeUnitsConsumed)?
   tx.meta.computeUnitsConsumed:null,
  successful_sell_observed:changed,
  route:"NOT_IDENTIFIED_AS_JUPITER_V2",
  slot:tx.slot,
  // Never return user wallets, transaction IDs, mints, tx payloads or logs.
  transaction_identifiers_disclosed:false,
  approvedForTrading:false,executable:false,trade_executed_by_moedaverde:false};
}
export function summarizeHistoricalSellSamples(samples){
 const rows=Array.isArray(samples)?samples.slice(0,4):[];
 const fees=rows.map(x=>x?.chain_fee_paid_lamports)
  .filter(x=>typeof x==="string"&&/^[0-9]+$/.test(x))
  .map(x=>BigInt(x));
 const observed=rows.filter(x=>x?.successful_sell_observed===true).length;
 return {status:observed>0?"HISTORICAL_SELL_CHAIN_EVIDENCE_FOUND":
   "HISTORICAL_SELL_EXECUTION_NOT_PROVEN",
  provider:"SOLANA_RPC_GET_TRANSACTION_READ_ONLY",
  evidence_version:HISTORICAL_SELL_EVIDENCE_VERSION,
  historical_sell_candidates_checked:rows.length,
  historical_successful_token_decreases:observed,
  historical_successful_txs_with_measured_fee:fees.length,
  measured_network_fee_min_lamports:fees.length?
   String(fees.reduce((a,b)=>a<b?a:b)):null,
  measured_network_fee_max_lamports:fees.length?
   String(fees.reduce((a,b)=>a>b?a:b)):null,
  sample_classifications:rows.map(x=>({status:x.status,
   fee_paid_lamports:x.chain_fee_paid_lamports,
   wallet_pays_fee:x.wallet_pays_transaction_fee===true,
   token_decrease_proved:x.token_decrease_proved===true,
   token_balance_coverage:x.token_balance_coverage??null})),
  // These were other wallets, venues and historical slots.
  jupiter_v2_sell_fee_measured:false,
  wallet_specific_future_sell_executable:false,
  realized_moedaverde_pnl:false,costsComplete:false,
  fillVerifiedForResearchTaker:false,approvedForTrading:false,
  trade_executed:false,
  note:"Actual historical Solana fees on observed wallets are NOT Jupiter V2 taker-specific future SELL fee estimates or evidence that the research wallet owns tokens."};
}


// Transport failures are separate from an available RPC response with result=null.
export async function fetchHistoricalSellReceipt(event,{endpoint,fetcher=fetch}={}){
 try{
  const response=await fetcher(endpoint,{
   method:"POST",headers:{"Content-Type":"application/json"},
   signal:AbortSignal.timeout(7000),
   body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",
    params:[event.signature,{encoding:"jsonParsed",commitment:"confirmed",maxSupportedTransactionVersion:0}]})
  });
  if(!response.ok)return unverified(response.status===429?
   "HISTORICAL_RPC_RATE_LIMITED":"HISTORICAL_RPC_HTTP_FAILURE");
  const body=await response.json();
  if(body?.error)return unverified("HISTORICAL_RPC_ERROR");
  if(!body||!Object.hasOwn(body,"result"))return unverified("HISTORICAL_RPC_RECEIPT_INVALID");
  return auditHistoricalSellReceipt(event,body.result);
 }catch(error){
  return unverified(error?.name==="TimeoutError"||error?.name==="AbortError"?
   "HISTORICAL_RPC_TIMEOUT":"HISTORICAL_RPC_RESPONSE_FAILURE");
 }
}
