// Jupiter V2 research transaction preview. No custody, signer, execution,
// order submission, swap execution, requestId storage or tx bytes in responses.
import {WSOL,validMint} from "./quote-guard.mjs";
const intString=x=>typeof x==="string"&&/^[1-9][0-9]*$/.test(x);
const pubkey=x=>typeof x==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const routers=new Set(["metis","jupiterz","dflow","okx"]);
export function makeV2TxPreviewUrl({mint,amount,researchTaker,observedWallet}={}){
 if(!validMint(mint)||!intString(amount)||!pubkey(researchTaker)||
    !pubkey(observedWallet)||researchTaker===observedWallet||
    researchTaker===mint||researchTaker===WSOL)return null;
 const url=new URL("https://api.jup.ag/swap/v2/order");
 url.search=new URLSearchParams({inputMint:WSOL,outputMint:mint,amount,
   taker:researchTaker}).toString();
 // No payer override; allow the same Jupiter aggregator competition.
 // A public key alone proves neither wallet ownership nor solvency.
 return url.toString();
}
const denied=reason=>({status:reason,assembled:false,
  executable:false,approvedForTrading:false,trade_executed:false});
// Official Jupiter /order errorCode meaning depends on the router.
// Only classify documented numeric codes. Never parse user-facing errorMessage.
export function classifyV2OrderBuildError(router,errorCode){
 if(!routers.has(router)||!Number.isSafeInteger(errorCode))return "ORDER_ERROR_UNCLASSIFIED";
 if(router==="jupiterz"){
  return {1:"ORDER_JUPITERZ_INSUFFICIENT_FUNDS",
   2:"ORDER_JUPITERZ_TOKEN_ACCOUNT_MISSING",
   3:"ORDER_JUPITERZ_TRANSACTION_BUILD_FAILED"}[errorCode]||
   "ORDER_ERROR_UNCLASSIFIED";
 }
 return {1:"ORDER_INSUFFICIENT_INPUT_FUNDS",
  2:"ORDER_INSUFFICIENT_SOL_FOR_GAS",
  3:"ORDER_BELOW_GASLESS_MINIMUM"}[errorCode]||
  "ORDER_ERROR_UNCLASSIFIED";
}
export function classifyV2PreparedOrder(order,{mint,amount}={}){
 if(!order||typeof order!=="object"){
  return denied("ORDER_NOT_ASSEMBLED");
 }
 const router=routers.has(order.router)?order.router:null;
 if(order.error||order.errorCode!=null){
  const code=Number.isSafeInteger(order.errorCode)?order.errorCode:null;
  const status=order.transaction===""&&code!==null&&router?
   classifyV2OrderBuildError(router,code):"ORDER_NOT_ASSEMBLED";
  return {...denied(status),router,upstream_error_code:code,
   // No raw upstream error text, transaction, requestId or wallet addresses.
   upstream_message_disclosed:false};
 }
 if(order.inputMint!==WSOL||order.outputMint!==mint||
    order.inAmount!==amount||!intString(order.outAmount)||
    !routers.has(order.router))
  return denied("ORDER_PRICE_AND_INPUT_NOT_VERIFIED");
 if(order.transaction===null||order.transaction===undefined)
  return denied("NO_TRANSACTION_WITH_TAKER");
 if(order.transaction==="")
  return {...denied("QUOTE_WITHOUT_BUILDABLE_TRANSACTION"),
   router:order.router};
 if(typeof order.transaction!=="string"||
    order.transaction.length<60||order.transaction.length>3600||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(order.transaction))
  return denied("ASSEMBLED_TRANSACTION_ENCODING_INVALID");
 if(order.transactionVersion!==undefined&&
    order.transactionVersion!==0&&order.transactionVersion!=="0")
  return denied("TRANSACTION_VERSION_NOT_SUPPORTED_BY_RESEARCH");
 const bps=x=>Number.isSafeInteger(x)&&x>=0&&x<=10000?x:null;
 return {status:"ASSEMBLED_ORDER_PENDING_INSPECTION",assembled:true,
  router:order.router,quote_out_raw:order.outAmount,
  total_fee_bps: bps(order.feeBps),
  platform_fee_bps:bps(order.platformFee?.feeBps),
  fee_mint:pubkey(order.feeMint)?order.feeMint:null,
  gasless:order.gasless===true,
  // Explicitly omit transaction, requestId, transaction bytes and addresses.
  transaction_bytes_disclosed:false,request_id_disclosed:false,
  executable:false,approvedForTrading:false,trade_executed:false};
}
const validFee=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000000;
const validUnits=x=>Number.isSafeInteger(x)&&x>=0&&x<=1400000;
export function evaluateV2TransactionResearch({orderStatus,txInfo,feeRpc,simulationRpc}={}){
 if(orderStatus?.status!=="ASSEMBLED_ORDER_PENDING_INSPECTION"||
    !txInfo||!Number.isSafeInteger(txInfo.requiredSignatures)||
    txInfo.requiredSignatures<1||txInfo.requiredSignatures>24||
    !Number.isSafeInteger(txInfo.messageSizeBytes)||
    txInfo.messageSizeBytes<=0||txInfo.messageSizeBytes>1232)
  return denied("TRANSACTION_PREVIEW_NOT_VALIDATED");
 const fee=feeRpc?.result?.value;
 const si=simulationRpc?.result?.value;
 const simulationStatus=si===undefined||si===null?
  "SIMULATION_UNAVAILABLE":si.err===null?
  "SIMULATED_WITHOUT_RPC_ERROR":"SIMULATED_WITH_RPC_ERROR";
 return {status:"UNSIGNED_TRANSACTION_RESEARCH_ONLY",
  source:"JUPITER_SWAP_V2_ORDER_WITH_PUBLIC_RESEARCH_TAKER",
  order_router:orderStatus.router,order_total_fee_bps:orderStatus.total_fee_bps,
  order_platform_fee_bps:orderStatus.platform_fee_bps,
  order_fee_mint:orderStatus.fee_mint,
  quote_out_raw:orderStatus.quote_out_raw,
  gasless:orderStatus.gasless,
  transaction_meta:{
   version:txInfo.version,required_signatures:txInfo.requiredSignatures,
   compiled_instructions:txInfo.compiledInstructions,
   address_lookup_tables:txInfo.lookupTableCount,
   message_bytes:txInfo.messageSizeBytes},
  rpc_fee_for_message:{
   status:validFee(fee)?"RPC_FEE_ESTIMATED_FOR_THIS_MESSAGE":"NOT_AVAILABLE",
   lamports:validFee(fee)?String(fee):null,
   warning:"RPC message fee is NOT a confirmed transaction cost or a fill. Signed/landed transaction may differ."
  },
  rpc_simulation:{
   status:simulationStatus,
   compute_units_consumed:validUnits(si?.unitsConsumed)?si.unitsConsumed:null,
   // Do not send raw logs, errors, account balances, signatures, or payloads.
   error_details_suppressed:true,
   warning:"Simulation ignores signature verification and is not signed execution; account balances may cause failure."
  },
  transaction_bytes_disclosed:false,request_id_disclosed:false,
  signed:false,broadcast:false,executable:false,fillVerified:false,
  costsComplete:false,approvedForTrading:false,trade_executed:false,
  note:"No real BUY was made. No SELL preview without real acquired token balance. No wallet ownership or funding is proven by a supplied public key."};
}
