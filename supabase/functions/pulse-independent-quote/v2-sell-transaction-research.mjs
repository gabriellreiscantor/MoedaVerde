// Unsigned SELL research. Actual inventory is re-read before GET /order. Only
// read-only Solana methods are reachable; no signing, custody or broadcast.
import {WSOL,validMint} from './quote-guard.mjs';
import {inspectSellInventory} from './v2-sell-readiness.mjs';
import {makeV2QuoteUrl,validateV2Price,classifyV2HttpFailure} from './jupiter-v2-research.mjs';
import {classifyV2OrderBuildError} from './v2-tx-preview.mjs';
import {auditUnsignedV0Message} from './v2-message-cost-audit.mjs';
const routers=new Set(['metis','jupiterz','dflow','okx']);
export function classifyPreparedSell(order,{owner,mint,amount}={}){
 const fail=status=>({status,assembled:false});
 if(!order||typeof order!=='object')return fail('SELL_ORDER_UNVERIFIED');
 if(order.error||order.errorCode!=null){
  return {...fail(order.transaction===''&&routers.has(order.router)?
   classifyV2OrderBuildError(order.router,order.errorCode):'SELL_ORDER_UNVERIFIED'),
   router:routers.has(order.router)?order.router:null};
 }
 if(order.taker!==owner)return fail('SELL_ORDER_TAKER_MISMATCH');
 const q=validateV2Price({...order,transaction:null},{inputMint:mint,outputMint:WSOL,amount});
 if(q.status!=='V2_QUOTE_INDICATIVE')return fail(q.status);
 if(order.transactionVersion!==0&&order.transactionVersion!=='0'&&order.transactionVersion!==undefined)
  return fail('SELL_TRANSACTION_VERSION_UNSUPPORTED');
 const tx=order.transaction;
 if(typeof tx!=='string'||tx.length<80||tx.length>1644||!/^[A-Za-z0-9+/]+={0,2}$/.test(tx))
  return fail('SELL_TRANSACTION_NOT_ASSEMBLED');
 return {status:'SELL_ASSEMBLED_PENDING_INSPECTION',assembled:true,router:q.router,
  out_lamports:q.out_raw,min_out_lamports:q.min_out_raw,slippage_bps:q.slippage_bps};
}
export function summarizeSellMessage({decoded,feeRpc,simulationRpc,nativeRpc}={}){
 const fee=feeRpc?.error?null:feeRpc?.result?.value;
 const s=simulationRpc?.error?null:simulationRpc?.result?.value;
 const native=nativeRpc?.error?null:nativeRpc?.result?.value;
 const feeValid=Number.isSafeInteger(fee)&&fee>=0&&fee<=100000000&&
  Number.isSafeInteger(feeRpc?.result?.context?.slot)&&feeRpc.result.context.slot>0;
 const nativeValid=Number.isSafeInteger(native)&&native>=0&&
  Number.isSafeInteger(nativeRpc?.result?.context?.slot)&&nativeRpc.result.context.slot>0;
 const simulation=s&&s.err===null?'SIMULATED_WITHOUT_RPC_ERROR':
  s&&s.err!==undefined?'SIMULATED_WITH_RPC_ERROR':'SIMULATION_UNAVAILABLE';
 const audit=auditUnsignedV0Message({instructions:decoded.instructions,
  requiredSignatures:decoded.requiredSignatures,feeLamports:feeValid?fee:null,
  usedCu:s?.unitsConsumed});
 const payerKnown=decoded.feePayerIsResearchOwner===true;
 return {rpc_fee_lamports:feeValid?String(fee):null,
  simulation,fee_breakdown:audit,fee_paid:false,
  fee_payer_is_research_owner:payerKnown,
  native_covers_network_fee:payerKnown&&feeValid&&nativeValid?native>=fee:null,
  network_fee_affordability_scope:'NETWORK_FEE_ONLY_EXCLUDES_RENT_AND_OTHER_DEBITS',
  cost_coverage:feeValid?'PARTIAL':'MISSING',
  message_meta:{required_signatures:decoded.requiredSignatures,
   message_bytes:decoded.messageBytes,compiled_instructions:decoded.instructions.length},
  transaction_bytes_disclosed:false,signed:false,broadcast:false,
  costsComplete:false,fillVerified:false,executable:false,approvedForTrading:false};
}
export async function researchSellTransaction({owner,mint,endpoint,key,decodeOrder,fetcher=fetch,now=()=>Date.now()}={}){
 const report={status:'SELL_PREVIEW_INPUT_INVALID',mode:'SHADOW_READ_ONLY',inventory:null,
  quote_status:'NOT_REQUESTED',quote_at:null,router:null,out_lamports:null,min_out_lamports:null,
  message_built:false,rpc_fee_lamports:null,simulation:'NOT_ATTEMPTED',
  cost_coverage:'MISSING',gate_5_of_5:'OPEN',blockers:[],signed:false,broadcast:false,
  costsComplete:false,fillVerified:false,executable:false,approvedForTrading:false,
  trade_executed:false,transaction_bytes_disclosed:false,
  cost_ledger:{network_fee:'MISSING_SELL_MESSAGE',priority_fee:'MISSING_SELL_MESSAGE',
   ata_rent:'NOT_ASSESSED_FOR_SELL',token_transfer_fee:'NOT_ASSESSED',tips:'NOT_ASSESSED',
   venue_fees:'DO_NOT_SUBTRACT_TWICE_FROM_QUOTE',fill_slippage:'UNOBSERVABLE_WITHOUT_FILL'}};
 if(!validMint(owner)||!validMint(mint)||mint===WSOL||owner===mint||
    typeof endpoint!=='string'||!endpoint.startsWith('https://')||typeof decodeOrder!=='function')return report;
 const start=now();
 const rpc=async(method,params)=>{
  // Fixed allowlist: callers cannot inject a broadcast or signing method.
  if(!['getTokenAccountsByOwner','getFeeForMessage','simulateTransaction','getBalance'].includes(method))return null;
  try{
   const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    signal:AbortSignal.timeout(4500),body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   return r.ok?await r.json():null;
  }catch{return null;}
 };
 report.inventory=inspectSellInventory(await rpc('getTokenAccountsByOwner',
  [owner,{mint},{encoding:'jsonParsed',commitment:'confirmed'}]),{owner,mint});
 if(report.inventory.status!=='SELL_INVENTORY_OBSERVED'){
  report.status=report.inventory.status;report.blockers=[report.status];return report;
 }
 if(!key){report.status='V2_KEY_NOT_CONFIGURED';return report;}
 // Amount is from our observed inventory, never another wallet's sell amount.
 const amount=report.inventory.token_raw;
 const url=new URL(makeV2QuoteUrl(mint,WSOL,amount));url.searchParams.set('taker',owner);
 let order;
 try{
  const r=await fetcher(url.toString(),{method:'GET',headers:{'x-api-key':key},signal:AbortSignal.timeout(7000)});
  if(!r.ok){report.status=classifyV2HttpFailure(r.status);return report;}
  order=await r.json();
 }catch{report.status='SELL_ORDER_RESPONSE_UNAVAILABLE';return report;}
 const classified=classifyPreparedSell(order,{owner,mint,amount});
 report.status=classified.status;report.quote_status=classified.status;
 report.router=classified.router??null;
 if(!classified.assembled)return report;
 if(now()<start||now()-start>15000){report.status='SELL_INVENTORY_ORDER_STALE';return report;}
 report.quote_at=new Date(now()).toISOString();
 let decoded;
 try{decoded=decodeOrder(order,owner);}catch{report.status='SELL_MESSAGE_UNREADABLE';return report;}
 if(!decoded||decoded.version!==0||decoded.allSignaturesZero!==true||
    decoded.researchOwnerIsSigner!==true||!Number.isSafeInteger(decoded.requiredSignatures)||
    decoded.requiredSignatures<1||decoded.requiredSignatures>24||
    !Number.isSafeInteger(decoded.messageBytes)||decoded.messageBytes<1||decoded.messageBytes>1232||
    !Array.isArray(decoded.instructions)||decoded.instructions.length>64||
    typeof decoded.serializedMessage!=='string'){
  report.status='SELL_MESSAGE_AUTHORITY_OR_SHAPE_UNVERIFIED';return report;
 }
 report.message_built=true;report.out_lamports=classified.out_lamports;
 report.min_out_lamports=classified.min_out_lamports;
 // Simulation uses the original message in memory. No signature is added.
 const [feeRpc,simulationRpc,nativeRpc]=await Promise.all([
  rpc('getFeeForMessage',[decoded.serializedMessage,{commitment:'confirmed'}]),
  rpc('simulateTransaction',[order.transaction,{encoding:'base64',sigVerify:false,
   replaceRecentBlockhash:true,commitment:'confirmed'}]),
  rpc('getBalance',[owner,{commitment:'confirmed'}])
 ]);
 Object.assign(report,summarizeSellMessage({decoded,feeRpc,simulationRpc,nativeRpc}));
 report.status=report.simulation==='SIMULATED_WITHOUT_RPC_ERROR'?
  'SELL_UNSIGNED_MESSAGE_SIMULATED_RESEARCH_ONLY':'SELL_UNSIGNED_MESSAGE_RESEARCH_BLOCKED';
 report.blockers=['FILL_NOT_VERIFIED','WALLET_CONTROL_NOT_PROVEN','SELL_COSTS_INCOMPLETE'];
 if(report.simulation!=='SIMULATED_WITHOUT_RPC_ERROR')report.blockers.push(report.simulation);
 if(report.native_covers_network_fee===false)report.blockers.push('SELL_NETWORK_FEE_BALANCE_INSUFFICIENT');
 if(report.inventory.token2022_extensions_require_review)report.blockers.push('TOKEN2022_EXTENSIONS_NOT_AUDITED');
 report.cost_ledger.network_fee=report.rpc_fee_lamports===null?'MISSING':'RPC_ESTIMATED_NOT_PAID';
 report.cost_ledger.priority_fee=report.fee_breakdown?.fee_reconciled?
  'MESSAGE_PRIORITY_RECONCILED_NOT_PAID':'PARTIAL_OR_UNVERIFIED';
 return report;
}
