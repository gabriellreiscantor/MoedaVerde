// Laboratory only: two Metis /build swaps in ONE unsigned simulated transaction.
// Does not prove a separate /order SELL, retained inventory, future fill or P&L.
import {WSOL,validMint} from './quote-guard.mjs';
import {classifyV2HttpFailure} from './jupiter-v2-research.mjs';
import {inspectNativeSolBalance} from './v2-sell-inventory-research.mjs';
import {inspectSellInventory} from './v2-sell-readiness.mjs';
import {auditUnsignedV0Message,COMPUTE_BUDGET_ID} from './v2-message-cost-audit.mjs';
export const ATOMIC_VERSION='JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V3';
export const JUPITER_SWAP_PROGRAM='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const compileCodes=new Set(['ATOMIC_LOOKUP_SNAPSHOTS_CONFLICT','ATOMIC_LOOKUP_TABLE_LIMIT',
 'ATOMIC_LOOKUP_RPC_UNVERIFIED','ATOMIC_LOOKUP_ACCOUNT_UNVERIFIED','ATOMIC_LOOKUP_DATA_UNVERIFIED',
 'ATOMIC_LOOKUP_CONTENTS_UNVERIFIED','ATOMIC_LOOKUP_STATE_UNVERIFIED',
 'ATOMIC_INSTRUCTION_DECODE_UNVERIFIED','ATOMIC_INSTRUCTION_LIMIT','ATOMIC_SWAP_COUNT_UNVERIFIED',
 'ATOMIC_REPEATED_NON_IDEMPOTENT_ATA','ATOMIC_MESSAGE_ACCOUNT_LIMIT','ATOMIC_MESSAGE_SIZE_LIMIT',
 'ATOMIC_SDK_COMPILE_UNAVAILABLE','ATOMIC_MESSAGE_SERIALIZATION_UNVERIFIED']);
const compositionFields=['lookup_tables_requested','lookup_tables_verified','instruction_count',
 'static_accounts','loaded_accounts','total_accounts','message_bytes','transaction_bytes',
 'transaction_byte_limit','account_limit'];
function safeComposition(value){
 const out={};
 for(const name of compositionFields)if(Number.isSafeInteger(value?.[name])&&
  value[name]>=0&&value[name]<=10000000)out[name]=value[name];
 return out;
}
// Never classify SDK error text or emit its message/stack (they may contain keys).
export function atomicCompileError(code,composition){
 const error=new Error('Atomic compilation blocked');
 error.atomicCode=compileCodes.has(code)?code:'ATOMIC_SDK_COMPILE_UNAVAILABLE';
 error.atomicComposition=safeComposition(composition);return error;
}
export function classifyAtomicCompileFailure(error){
 return {status:compileCodes.has(error?.atomicCode)?error.atomicCode:'ATOMIC_MESSAGE_OR_LOOKUPS_UNVERIFIED',
  composition:safeComposition(error?.atomicComposition)};
}
const pubkey=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const uint=x=>typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x)&&x.length<=20&&
 BigInt(x)<=18446744073709551615n?BigInt(x):null;
const positive=x=>{const n=uint(x);return n!==null&&n>0n?n:null;};
const from64=x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0));
export function makeAtomicBuildUrl({owner,inputMint,outputMint,amount,maxAccounts=32}={}){
 if(!validMint(owner)||!(validMint(inputMint)||inputMint===WSOL)||
    !(validMint(outputMint)||outputMint===WSOL)||inputMint===outputMint||positive(amount)===null||
    ![32,64].includes(maxAccounts))return null;
 const u=new URL('https://api.jup.ag/swap/v2/build');
 u.search=new URLSearchParams({taker:owner,inputMint,outputMint,amount,slippageBps:'100',
  transactionVersion:'0',maxAccounts:String(maxAccounts),wrapAndUnwrapSol:'true'}).toString();
 return u.toString();
}
// Error bodies stay internal. Only HTTP code and a fixed reason enum may leave
// the adapter. "No routes found" can mean request constraints, not just liquidity.
export function classifyAtomicBuildFailure(httpStatus,payload){
 const text=typeof payload?.error==='string'?payload.error:
  typeof payload?.message==='string'?payload.message:null;
 let reason='UNVERIFIED_ERROR_BODY',status=classifyV2HttpFailure(httpStatus);
 if(httpStatus===400&&typeof text==='string'&&text.length<=512){
  if(/^no routes? found\.?$/i.test(text.trim())){
   reason='NO_ROUTE_FOR_REQUEST';status='ATOMIC_BUILD_NO_ROUTE_FOR_REQUEST';
  }else if(/^(invalid|missing|required|failed to parse|unable to parse)\b/i.test(text.trim())){
   reason='PARAMETERS_REJECTED';status='ATOMIC_BUILD_PARAMETERS_REJECTED';
  }else if(/^insufficient\s+(funds|balance)\b/i.test(text.trim())){
   reason='INPUT_OR_FEE_FUNDING_REJECTED';status='ATOMIC_BUILD_FUNDING_REJECTED';
  }
 }
 return {status,verified:false,http_status:Number.isSafeInteger(httpStatus)&&
  httpStatus>=100&&httpStatus<=599?httpStatus:null,provider_reason:reason};
}
async function readBoundedBuildFailure(response){
 let payload=null;
 try{
  const length=Number(response.headers?.get?.('content-length'));
  if(!Number.isFinite(length)||length<=4096){
   let text=null;
   if(response.body?.getReader){
    const reader=response.body.getReader(),chunks=[];let total=0,oversized=false;
    try{
     for(;;){
      const next=await reader.read();if(next.done)break;
      total+=next.value.length;
      if(total>4096){oversized=true;await reader.cancel();break;}
      chunks.push(next.value);
     }
    }finally{reader.releaseLock();}
    if(!oversized){
     const bytes=new Uint8Array(total);let offset=0;
     for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
     text=new TextDecoder().decode(bytes);
    }
   }else if(typeof response.text==='function')text=await response.text();
   if(typeof text==='string'&&text.length<=4096)payload=JSON.parse(text);
  }else if(response.body?.cancel){
   await response.body.cancel();
  }
 }catch{/* Unknown/malformed bodies do not become invented causes. */}
 return classifyAtomicBuildFailure(response.status,payload);
}
export function inspectAtomicBuild(build,{owner,inputMint,outputMint,amount}={}){
 const fail=status=>({status,verified:false});
 if(!build||build.error||build.transaction!=null||build.inputMint!==inputMint||
    build.outputMint!==outputMint||build.inAmount!==amount||build.swapMode!=='ExactIn'||
    ![0,'0'].includes(build.transactionVersion))return fail('ATOMIC_BUILD_CONTRACT_UNVERIFIED');
 const out=positive(build.outAmount),min=positive(build.otherAmountThreshold);
 if(out===null||min===null||min>out||build.slippageBps!==100)return fail('ATOMIC_BUILD_AMOUNTS_UNVERIFIED');
 if(!Array.isArray(build.routePlan)||build.routePlan.length<1||build.routePlan.length>16||
    build.routePlan.some(x=>!pubkey(x?.swapInfo?.ammKey)))return fail('ATOMIC_BUILD_ROUTE_UNVERIFIED');
 if(!Array.isArray(build.setupInstructions)||!Array.isArray(build.otherInstructions)||
    !Array.isArray(build.computeBudgetInstructions)||build.setupInstructions.length>12||
    build.otherInstructions.length>8||build.computeBudgetInstructions.length>1||
    build.tipInstruction!=null)return fail('ATOMIC_BUILD_INSTRUCTIONS_UNVERIFIED');
 const instructions=[...build.setupInstructions,build.swapInstruction,
  ...build.otherInstructions,...(build.cleanupInstruction?[build.cleanupInstruction]:[])];
 if(build.swapInstruction?.programId!==JUPITER_SWAP_PROGRAM)
  return fail('ATOMIC_SWAP_PROGRAM_UNVERIFIED');
 for(const ix of [...instructions,...build.computeBudgetInstructions]){
  // Account metas may repeat a key. The 64-account guard applies to the
  // compiled message's UNIQUE accounts, not positions in one instruction.
  if(!pubkey(ix?.programId)||!Array.isArray(ix.accounts)||ix.accounts.length>256||
     typeof ix.data!=='string'||ix.data.length>344||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(ix.data))
   return fail('ATOMIC_BUILD_INSTRUCTIONS_UNVERIFIED');
  if(ix.accounts.some(a=>!pubkey(a?.pubkey)||typeof a.isSigner!=='boolean'||
    typeof a.isWritable!=='boolean'||a.isSigner&&a.pubkey!==owner))
   return fail('ATOMIC_FOREIGN_SIGNER_BLOCKED');
  try{if(from64(ix.data).length>256)return fail('ATOMIC_BUILD_INSTRUCTIONS_UNVERIFIED');}
  catch{return fail('ATOMIC_BUILD_INSTRUCTIONS_UNVERIFIED');}
 }
 const maps=build.addressesByLookupTableAddress??{};
 if(typeof maps!=='object'||Array.isArray(maps)||Object.keys(maps).length>8||
    Object.entries(maps).some(([key,list])=>!pubkey(key)||!Array.isArray(list)||
     list.length>256||list.some(x=>!pubkey(x))))return fail('ATOMIC_LOOKUP_MAP_UNVERIFIED');
 const meta=build.blockhashWithMetadata;
 if(!Array.isArray(meta?.blockhash)||meta.blockhash.length!==32||
    meta.blockhash.some(n=>!Number.isInteger(n)||n<0||n>255)||
    !Number.isSafeInteger(meta.lastValidBlockHeight)||meta.lastValidBlockHeight<=0)
  return fail('ATOMIC_BLOCKHASH_UNVERIFIED');
 let price=0n;
 for(const ix of build.computeBudgetInstructions){
  const data=from64(ix.data);
  if(ix.programId!==COMPUTE_BUDGET_ID||ix.accounts.length||data.length!==9||data[0]!==3)
   return fail('ATOMIC_COMPUTE_BUDGET_UNVERIFIED');
  price=new DataView(data.buffer,data.byteOffset,data.byteLength).getBigUint64(1,true);
 }
 // The maximum-CU laboratory simulation must also fit the explicit fee bound.
 if((1400000n*price+999999n)/1000000n>1000000n)return fail('ATOMIC_PRIORITY_ABOVE_LAB_LIMIT');
 return {status:'ATOMIC_BUILD_VERIFIED',verified:true,out_raw:String(out),min_out_raw:String(min),
  price_micro_lamports:String(price),instructions};
}
function validCompiled(x,owner){
 return x?.version===0&&x.allSignaturesZero===true&&x.feePayer===owner&&
  x.requiredSignatures===1&&x.swapCount===2&&Number.isSafeInteger(x.transactionBytes)&&
  x.transactionBytes>=80&&x.transactionBytes<=1232&&Number.isSafeInteger(x.messageBytes)&&
  x.messageBytes>0&&x.messageBytes<=1232&&Array.isArray(x.instructions)&&x.instructions.length<=64&&
  typeof x.transactionBase64==='string'&&typeof x.messageBase64==='string';
}
function inspectSimulation(rpc){
 const r=rpc?.result,v=r?.value;
 if(rpc?.error||!Number.isSafeInteger(r?.context?.slot)||r.context.slot<=0||!v||
    !Object.hasOwn(v,'err'))return {status:'ATOMIC_SIMULATION_UNAVAILABLE',ok:false};
 if(v.err!==null)return {status:'ATOMIC_SIMULATION_RPC_ERROR',ok:false,
  failed_instruction:Number.isSafeInteger(v.err?.InstructionError?.[0])?
   v.err.InstructionError[0]:null};
 if(!Number.isSafeInteger(v.unitsConsumed)||v.unitsConsumed<1||v.unitsConsumed>1400000)
  return {status:'ATOMIC_SIMULATION_COMPUTE_UNVERIFIED',ok:false};
 return {status:'SIMULATED_WITHOUT_RPC_ERROR',ok:true,used_cu:v.unitsConsumed,slot:r.context.slot};
}
export async function researchAtomicRoundtrip({owner,mint,stakeSol,endpoint,key,compile,fetcher=fetch,now=()=>Date.now()}={}){
 const report={version:ATOMIC_VERSION,status:'ATOMIC_RESEARCH_INPUT_INVALID',
  scope:'TWO_SWAPS_IN_ONE_SIMULATED_TRANSACTION_METIS_BUILD',
  provider:'JUPITER_SWAP_V2_BUILD',router:'metis',mode:'SHADOW_READ_ONLY',
  native_sol:null,initial_token_inventory:null,builds_verified:0,message_built:false,
  build_attempts:[],failed_stage:null,provider_http_status:null,provider_reason:null,
  compiler_status:null,composition:null,
  simulation:'NOT_ATTEMPTED',rpc_fee_lamports:null,fee_paid:false,
  standalone_sell_verified:false,order_meta_aggregator_costs_verified:false,
  token_inventory_persisted:false,gate_5_of_5:'OPEN',cost_coverage:'MISSING',
  costsComplete:false,fillVerified:false,approvedForTrading:false,trade_executed:false,
  signed:false,broadcast:false,executable:false,addresses_disclosed:false,
  cost_ledger:{network_fee:'MISSING_MESSAGE',priority_fee:'MISSING_MESSAGE',
   ata_rent:'NOT_ASSESSED_FOR_THIS_COMPOSED_MESSAGE',token_transfer_fee:'NOT_ASSESSED',
   venue_fees:'EMBEDDED_IN_BUILD_QUOTES_DO_NOT_SUBTRACT_TWICE',
   standalone_sell_fee:'NOT_MEASURED',order_platform_fee:'DIFFERENT_API_NOT_VERIFIED',
   future_fill_slippage:'UNOBSERVABLE_WITHOUT_FILL'}};
 const stop=status=>({...report,status});
 if(!validMint(owner)||!validMint(mint)||owner===mint||stakeSol!==0.01||
    typeof endpoint!=='string'||!endpoint.startsWith('https://')||typeof compile!=='function')return report;
 const start=now(),fresh=()=>now()>=start&&now()-start<=35000;
 const rpc=async(method,params)=>{
  if(!['getBalance','getTokenAccountsByOwner','getMultipleAccounts','simulateTransaction','getFeeForMessage'].includes(method))return null;
  try{
   const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    signal:AbortSignal.timeout(5000),body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   return r.ok?await r.json():null;
  }catch{return null;}
 };
 const [native,inventory]=await Promise.all([
  rpc('getBalance',[owner,{commitment:'confirmed'}]),
  rpc('getTokenAccountsByOwner',[owner,{mint},{encoding:'jsonParsed',commitment:'confirmed'}])]);
 report.native_sol=inspectNativeSolBalance(native);
 report.initial_token_inventory=inspectSellInventory(inventory,{owner,mint});
 if(!report.native_sol.balance_proven)return stop('ATOMIC_NATIVE_BALANCE_UNVERIFIED');
 const spend='10000000';report.stake_lamports=spend;
 if(BigInt(report.native_sol.lamports)<BigInt(spend))return stop('ATOMIC_NATIVE_BELOW_STAKE');
 if(!report.initial_token_inventory.balance_proven)return stop('ATOMIC_INITIAL_TOKEN_INVENTORY_UNVERIFIED');
 if(report.initial_token_inventory.token_raw!=='0')return stop('ATOMIC_HELD_TOKEN_USE_STANDALONE_SELL_RESEARCH');
 if(Math.abs(report.native_sol.slot-report.initial_token_inventory.slot)>150||!fresh())
  return stop('ATOMIC_BALANCE_SNAPSHOTS_INCOMPARABLE');
 if(!key)return stop('V2_KEY_NOT_CONFIGURED');
 const build=async(stage,inputMint,outputMint,amount)=>{
  for(const maxAccounts of [32,64]){
   if(!fresh())return {status:'ATOMIC_BUILD_PAIR_STALE',verified:false};
   let result;
   try{
    const r=await fetcher(makeAtomicBuildUrl({owner,inputMint,outputMint,amount,maxAccounts}),
     {method:'GET',headers:{'x-api-key':key},signal:AbortSignal.timeout(7000)});
    if(!r.ok)result=await readBoundedBuildFailure(r);
    else{
     const raw=await r.json();
     result={...inspectAtomicBuild(raw,{owner,inputMint,outputMint,amount}),raw,
      http_status:200,provider_reason:null};
    }
   }catch{result={status:'ATOMIC_BUILD_RESPONSE_UNAVAILABLE',verified:false,
    http_status:null,provider_reason:'NETWORK_OR_RESPONSE_UNAVAILABLE'};}
   report.build_attempts.push({stage,max_accounts:maxAccounts,status:result.status,
    http_status:result.http_status,provider_reason:result.provider_reason});
   if(maxAccounts===32&&result.http_status===400&&result.provider_reason==='NO_ROUTE_FOR_REQUEST')continue;
   return result;
  }
 };
 const buildBlocked=(stage,result)=>{
  report.failed_stage=stage;report.provider_http_status=result.http_status??null;
  report.provider_reason=result.provider_reason??null;return stop(result.status);
 };
 const compileBlocked=(stage,error)=>{
  const failure=classifyAtomicCompileFailure(error);
  report.failed_stage=stage;report.compiler_status=failure.status;
  report.composition=failure.composition;return stop(failure.status);
 };
 const buy=await build('BUY',WSOL,mint,spend);
 report.buy_build_status=buy.status;
 if(!buy.verified)return buildBlocked('BUY_BUILD',buy);
 report.builds_verified=1;report.buy_expected_tokens_raw=buy.out_raw;
 report.buy_min_tokens_raw=buy.min_out_raw;
 // This amount is funded by the preceding BUY in the SAME simulation. Never
 // claim these tokens are held on-chain, or fabricate an initial account balance.
 const sell=await build('SELL',mint,WSOL,buy.min_out_raw);
 report.sell_build_status=sell.status;
 if(!sell.verified)return buildBlocked('SELL_BUILD',sell);
 report.builds_verified=2;report.sell_input_raw=buy.min_out_raw;
 report.sell_expected_lamports=sell.out_raw;report.sell_min_lamports=sell.min_out_raw;
 report.buy_funds_sell_scope='WITHIN_SAME_SIMULATION_ONLY';
 if(!fresh())return stop('ATOMIC_BUILD_PAIR_STALE');
 const price=BigInt(buy.price_micro_lamports)>BigInt(sell.price_micro_lamports)?
  buy.price_micro_lamports:sell.price_micro_lamports;
 let initial;
 try{initial=await compile({owner,buy:buy.raw,sell:sell.raw,
  computeUnitLimit:1400000,computeUnitPrice:price,rpc});}
 catch(error){return compileBlocked('MESSAGE_COMPILE',error);}
 if(!validCompiled(initial,owner)){
  report.failed_stage='MESSAGE_COMPILE';return stop('ATOMIC_MESSAGE_AUTHORITY_OR_SIZE_UNVERIFIED');
 }
 report.compiler_status='ATOMIC_MESSAGE_COMPILED';report.composition=safeComposition(initial.composition);
 report.message_built=true;
 if(!fresh())return stop('ATOMIC_MESSAGE_STALE');
 const params=x=>[x.transactionBase64,{encoding:'base64',commitment:'confirmed',
  sigVerify:false,replaceRecentBlockhash:true,innerInstructions:true}];
 const first=inspectSimulation(await rpc('simulateTransaction',params(initial)));
 report.simulation=first.status;
 if(!first.ok){report.failed_stage='INITIAL_SIMULATION';
  report.failed_instruction=first.failed_instruction??null;return stop(first.status);}
 const limit=Math.min(1400000,Math.ceil(first.used_cu*1.2));
 let final;
 try{final=await compile({owner,buy:buy.raw,sell:sell.raw,
  computeUnitLimit:limit,computeUnitPrice:price,rpc});}
 catch(error){return compileBlocked('FINAL_MESSAGE_COMPILE',error);}
 if(!validCompiled(final,owner)){
  report.failed_stage='FINAL_MESSAGE_COMPILE';return stop('ATOMIC_MESSAGE_AUTHORITY_OR_SIZE_UNVERIFIED');
 }
 report.composition=safeComposition(final.composition);
 if(!fresh())return stop('ATOMIC_MESSAGE_STALE');
 const [simRpc,feeRpc]=await Promise.all([
  rpc('simulateTransaction',params(final)),
  rpc('getFeeForMessage',[final.messageBase64,{commitment:'confirmed'}])]);
 const last=inspectSimulation(simRpc);report.simulation=last.status;
 if(!last.ok){report.failed_stage='FINAL_SIMULATION';
  report.failed_instruction=last.failed_instruction??null;return stop(last.status);}
 if(!fresh()||Math.abs(last.slot-report.native_sol.slot)>150)return stop('ATOMIC_FINAL_SNAPSHOT_STALE');
 const fee=feeRpc?.error?null:feeRpc?.result?.value,feeSlot=feeRpc?.result?.context?.slot;
 if(!Number.isSafeInteger(fee)||fee<0||fee>10000000||!Number.isSafeInteger(feeSlot)||
    feeSlot<=0||Math.abs(feeSlot-last.slot)>20)return stop('ATOMIC_MESSAGE_FEE_UNVERIFIED');
 const audit=auditUnsignedV0Message({instructions:final.instructions,requiredSignatures:1,
  feeLamports:fee,usedCu:last.used_cu});
 report.rpc_fee_lamports=String(fee);report.fee_breakdown=audit;
 report.message_meta={transaction_bytes:final.transactionBytes,message_bytes:final.messageBytes,
  instructions:final.instructions.length,required_signatures:1,swap_instructions:2,
  compute_unit_limit:limit,used_compute_units:last.used_cu};
 report.cost_coverage='PARTIAL';report.cost_ledger.network_fee='RPC_ESTIMATED_COMPOSED_MESSAGE_NOT_PAID';
 report.cost_ledger.priority_fee=audit.fee_reconciled?'RECONCILED_COMPOSED_MESSAGE':'UNRECONCILED';
 report.native_covers_stake_and_network_fee=BigInt(report.native_sol.lamports)>=BigInt(spend)+BigInt(fee);
 report.native_affordability_scope='STAKE_AND_MESSAGE_FEE_ONLY_EXCLUDES_RENT_AND_OTHER_DEBITS';
 report.simulation_slot=last.slot;report.fee_slot=feeSlot;report.checked_at=new Date(now()).toISOString();
 if(!audit.fee_reconciled)return stop('ATOMIC_MESSAGE_FEE_NOT_RECONCILED');
 if(!report.native_covers_stake_and_network_fee)return stop('ATOMIC_NATIVE_BELOW_STAKE_AND_MESSAGE_FEE');
 return stop('ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
}
