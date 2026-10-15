// Laboratory only: two Metis /build swaps in ONE unsigned simulated transaction.
// Does not prove a separate /order SELL, retained inventory, future fill or P&L.
import {WSOL,validMint} from './quote-guard.mjs';
import {classifyV2HttpFailure} from './jupiter-v2-research.mjs';
import {inspectNativeSolBalance} from './v2-sell-inventory-research.mjs';
import {inspectSellInventory} from './v2-sell-readiness.mjs';
import {auditUnsignedV0Message,COMPUTE_BUDGET_ID} from './v2-message-cost-audit.mjs';
import {researchAtomicCosts} from './v2-atomic-cost-research.mjs';
import {auditSimulationCash,summarizeMessageCosts} from './v2-simulation-cash-audit.mjs';
export const ATOMIC_VERSION='JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V10';
export const JUPITER_SWAP_PROGRAM='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const compileCodes=new Set(['ATOMIC_LOOKUP_SNAPSHOTS_CONFLICT','ATOMIC_LOOKUP_TABLE_LIMIT',
 'ATOMIC_LOOKUP_RPC_UNVERIFIED','ATOMIC_LOOKUP_ACCOUNT_UNVERIFIED','ATOMIC_LOOKUP_DATA_UNVERIFIED',
 'ATOMIC_LOOKUP_CONTENTS_UNVERIFIED','ATOMIC_LOOKUP_STATE_UNVERIFIED',
 'ATOMIC_INSTRUCTION_DECODE_UNVERIFIED','ATOMIC_INSTRUCTION_LIMIT','ATOMIC_SWAP_COUNT_UNVERIFIED',
 'ATOMIC_REPEATED_NON_IDEMPOTENT_ATA','ATOMIC_MESSAGE_ACCOUNT_LIMIT','ATOMIC_MESSAGE_SIZE_LIMIT',
 'ATOMIC_SDK_COMPILE_UNAVAILABLE','ATOMIC_MESSAGE_SERIALIZATION_UNVERIFIED']);
const compositionFields=['lookup_tables_requested','lookup_tables_verified','instruction_count',
 'static_accounts','loaded_accounts','total_accounts','message_bytes','transaction_bytes',
 'transaction_byte_limit','account_limit','lookup_tables_used'];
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
const safeDexLabel=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(x);
export function makeAtomicBuildUrl({owner,inputMint,outputMint,amount,maxAccounts=40,dexLabel=null}={}){
 if(!validMint(owner)||!(validMint(inputMint)||inputMint===WSOL)||
    !(validMint(outputMint)||outputMint===WSOL)||inputMint===outputMint||positive(amount)===null||
    ![32,40,48,64].includes(maxAccounts)||dexLabel!==null&&!safeDexLabel(dexLabel))return null;
 const u=new URL('https://api.jup.ag/swap/v2/build');
 u.search=new URLSearchParams({taker:owner,inputMint,outputMint,amount,slippageBps:'100',
  transactionVersion:'0',maxAccounts:String(maxAccounts),wrapAndUnwrapSol:'true'}).toString();
 if(dexLabel!==null)u.searchParams.set('dexes',dexLabel);
 return u.toString();
}
function commonEndpointVenue(buy,sell,mint){
 // Derive one exact case-sensitive label from both verified route plans.
 // A venue-only request may still have multiple hops; never call it direct.
 const labels=b=>b.raw.routePlan.filter(x=>x.swapInfo.inputMint===mint||x.swapInfo.outputMint===mint)
  .map(x=>x.swapInfo.label).filter(safeDexLabel);
 const sells=new Set(labels(sell));return labels(buy).find(x=>sells.has(x))??null;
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
function validCompiled(x,owner,swaps=2){
 return x?.version===0&&x.allSignaturesZero===true&&x.feePayer===owner&&
  x.requiredSignatures===1&&x.swapCount===swaps&&Number.isSafeInteger(x.transactionBytes)&&
  x.transactionBytes>=80&&x.transactionBytes<=1232&&Number.isSafeInteger(x.messageBytes)&&
  x.messageBytes>0&&x.messageBytes<=1232&&Array.isArray(x.instructions)&&x.instructions.length<=64&&
  typeof x.transactionBase64==='string'&&typeof x.messageBase64==='string';
}
const instructionErrorNames=new Set(['Custom','InvalidArgument','InvalidInstructionData','InvalidAccountData',
 'AccountDataTooSmall','InsufficientFunds','IncorrectProgramId','MissingRequiredSignature',
 'AccountAlreadyInitialized','UninitializedAccount','NotEnoughAccountKeys','AccountNotRentExempt',
 'ComputationalBudgetExceeded','ProgramFailedToComplete','PrivilegeEscalation','InvalidSeeds',
 'IllegalOwner','InvalidAccountOwner','ReadonlyDataModified','ReadonlyLamportChange']);
const transactionErrorNames=new Set(['AccountNotFound','ProgramAccountNotFound','InsufficientFundsForFee',
 'InvalidAccountIndex','BlockhashNotFound','TooManyAccountLocks','MaxLoadedAccountsDataSizeExceeded',
 'InvalidLoadedAccountsDataSizeLimit','InvalidProgramForExecution','SanitizeFailure']);
function simulationErrorDetail(error){
 const instruction=error?.InstructionError;
 if(Array.isArray(instruction)&&instruction.length===2&&Number.isSafeInteger(instruction[0])&&
    instruction[0]>=0&&instruction[0]<64){
  const code=instruction[1]?.Custom;
  const custom=Number.isSafeInteger(code)&&code>=0&&code<=4294967295;
  return {kind:'INSTRUCTION_ERROR',instruction_index:instruction[0],
   error_name:custom?'Custom':instructionErrorNames.has(instruction[1])?instruction[1]:'UNVERIFIED_INSTRUCTION_ERROR',
   custom_code:custom?code:null};
 }
 return {kind:transactionErrorNames.has(error)?error:'UNCLASSIFIED_RPC_ERROR'};
}
function inspectSimulation(rpc){
 const r=rpc?.result,v=r?.value;
 if(rpc?.error||!Number.isSafeInteger(r?.context?.slot)||r.context.slot<=0||!v||
    !Object.hasOwn(v,'err'))return {status:'ATOMIC_SIMULATION_UNAVAILABLE',ok:false};
 if(v.err!==null)return {status:'ATOMIC_SIMULATION_RPC_ERROR',ok:false,error_detail:simulationErrorDetail(v.err),
  failed_instruction:Number.isSafeInteger(v.err?.InstructionError?.[0])?
   v.err.InstructionError[0]:null};
 if(!Number.isSafeInteger(v.unitsConsumed)||v.unitsConsumed<1||v.unitsConsumed>1400000)
  return {status:'ATOMIC_SIMULATION_COMPUTE_UNVERIFIED',ok:false};
 return {status:'SIMULATED_WITHOUT_RPC_ERROR',ok:true,used_cu:v.unitsConsumed,slot:r.context.slot};
}
async function isolatedSellResearch({owner,sell,inventory,nativeLamports,compile,rpc,costRpc,limit,simulationSlot,fresh}){
 const report={version:'ISOLATED_METIS_SELL_MESSAGE_FEE_V2',
  status:'ISOLATED_SELL_ADAPTER_UNAVAILABLE',scope:'SINGLE_METIS_BUILD_SELL_MESSAGE_NOT_ORDER',
  amount_basis:'MINIMUM_BUY_OUTPUT_FROM_ATOMIC_QUOTE_NOT_ONCHAIN_HOLDINGS',
  inventory_condition:inventory?.balance_proven&&inventory.token_raw==='0'?
   'BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY':'INVENTORY_UNVERIFIED',
  message_built:false,simulation:'NOT_ATTEMPTED',simulation_error:null,rpc_fee_lamports:null,
  cost_audit:null,cash_audit:null,cost_summary:null,
  network_and_priority_only:true,rpc_fee_scope:'NETWORK_AND_PRIORITY_ONLY',rent_assessed:false,actual_fee_paid:false,
  compute_budget_basis:'ATOMIC_MEASURED_LIMIT_WITH_SELL_BUILD_UNIT_PRICE',
  order_meta_aggregator_costs_verified:false,standalone_sell_verified:false,
  approvedForTrading:false,costsComplete:false,fillVerified:false,signed:false,broadcast:false};
 if(typeof compile?.isolatedSell!=='function')return report;
 if(!fresh())return {...report,status:'ISOLATED_SELL_QUOTE_STALE'};
 let message;
 try{message=await compile.isolatedSell({owner,sell:sell.raw,computeUnitLimit:limit,
  computeUnitPrice:sell.price_micro_lamports,rpc});}
 catch(error){return {...report,status:classifyAtomicCompileFailure(error).status};}
 if(!validCompiled(message,owner,1))return {...report,status:'ISOLATED_SELL_MESSAGE_UNVERIFIED'};
 report.message_built=true;report.message_meta={transaction_bytes:message.transactionBytes,
  message_bytes:message.messageBytes,instructions:message.instructions.length,swaps:1,
  compute_unit_limit:limit,composition:safeComposition(message.composition)};
 if(!fresh())return {...report,status:'ISOLATED_SELL_QUOTE_STALE'};
 const [feeRpc,simRpc]=await Promise.all([
  rpc('getFeeForMessage',[message.messageBase64,{commitment:'confirmed'}]),
  rpc('simulateTransaction',[message.transactionBase64,{encoding:'base64',commitment:'confirmed',
   sigVerify:false,replaceRecentBlockhash:true,innerInstructions:true}])]);
 const simulation=inspectSimulation(simRpc);
 report.simulation=simulation.status;report.simulation_error=simulation.error_detail??null;
 const fee=feeRpc?.error?null:feeRpc?.result?.value,slot=feeRpc?.result?.context?.slot;
 if(Number.isSafeInteger(fee)&&fee>=0&&fee<=10000000&&Number.isSafeInteger(slot)&&
    slot>0&&Math.abs(slot-simulationSlot)<=20){
  report.rpc_fee_lamports=String(fee);report.fee_slot=slot;
  report.fee_breakdown=auditUnsignedV0Message({instructions:message.instructions,
   requiredSignatures:1,feeLamports:fee,usedCu:simulation.ok?simulation.used_cu:undefined});
 }
 report.simulated_compute_scope=simulation.ok?'COMPLETED_VM_SIMULATION':
  'FAILED_OR_UNAVAILABLE_SIMULATION_NOT_SUCCESSFUL_SELL_CU';
 report.quote_still_fresh=fresh();
 // Failed SELL simulation must never supply a completed execution ledger.
 // Its own ATA requirements can still be estimated from conditional chain state.
 const anchor=Number.isSafeInteger(simRpc?.result?.context?.slot)&&simRpc.result.context.slot>0?
  simRpc.result.context.slot:simulationSlot;
 try{report.cost_audit=await researchAtomicCosts({plan:message.costPlan,rpc:costRpc,
   simulationRpc:simRpc,simulationSlot:anchor,keyBytes:message.keyBytes,
   compileSizeProbe:message.compileToken2022SizeProbe});}
 catch{report.cost_audit={status:'ATOMIC_COST_DATA_UNVERIFIED',costsComplete:false,actual_paid:false};}
 report.rent_assessed=report.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports!=null;
 report.reserve_scope='CONDITIONAL_CHAIN_ATAS_FOR_THIS_SINGLE_SELL_NOT_SUCCESSFUL_EXECUTION';
 report.cash_audit=auditSimulationCash({context:message.cashContext,simulationRpc:simRpc,
  feeLamports:report.fee_breakdown?.fee_reconciled?report.rpc_fee_lamports:null});
 report.cost_summary=summarizeMessageCosts({feeLamports:report.fee_breakdown?.fee_reconciled?
  report.rpc_fee_lamports:null,costAudit:report.cost_audit,cashAudit:report.cash_audit,
  stakeLamports:'0',nativeLamports});
 report.cost_summary.required_token_input_is_excluded_from_native_budget=true;
 report.quote_still_fresh=fresh();
 // Even an unexpected successful simulation cannot promote an initial ZERO
 // inventory snapshot into owned tokens. No balance overrides or fabricated state.
 report.status=simulation.ok&&report.inventory_condition==='BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY'?
  'ISOLATED_SELL_INVENTORY_SNAPSHOTS_REQUIRE_REVIEW':
  report.fee_breakdown?.fee_reconciled?'ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED':
   'ISOLATED_SELL_FEE_UNVERIFIED_EXECUTION_BLOCKED';
 return report;
}
export async function researchAtomicRoundtrip({owner,mint,stakeSol,endpoint,key,compile,fetcher=fetch,now=()=>Date.now()}={}){
 const report={version:ATOMIC_VERSION,status:'ATOMIC_RESEARCH_INPUT_INVALID',
  scope:'TWO_SWAPS_IN_ONE_SIMULATED_TRANSACTION_METIS_BUILD',
  provider:'JUPITER_SWAP_V2_BUILD',router:'metis',mode:'SHADOW_READ_ONLY',
  native_sol:null,initial_token_inventory:null,builds_verified:0,message_built:false,
  build_attempts:[],failed_stage:null,provider_http_status:null,provider_reason:null,
  compiler_status:null,composition:null,route_search_attempts:[],selected_route_profile:null,
  route_search_exhausted:false,
  simulation:'NOT_ATTEMPTED',simulation_error:null,rpc_fee_lamports:null,fee_paid:false,
  cost_audit:null,cash_audit:null,cost_summary:null,isolated_sell:null,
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
  if(!['getBalance','getTokenAccountsByOwner','getMultipleAccounts','simulateTransaction','getFeeForMessage',
   'getMinimumBalanceForRentExemption','getEpochInfo'].includes(method))return null;
  try{
   const r=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    signal:AbortSignal.timeout(5000),body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   return r.ok?await r.json():{error:{http_status:Number.isSafeInteger(r.status)&&
    r.status>=100&&r.status<=599?r.status:null}};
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
 let buildRequests=0;
 const build=async(stage,inputMint,outputMint,amount,{maxAccounts,profile,dexLabel=null})=>{
   if(!fresh()||buildRequests>=8)return {status:'ATOMIC_BUILD_PAIR_STALE',verified:false};
   buildRequests++;
   let result;
   try{
    const r=await fetcher(makeAtomicBuildUrl({owner,inputMint,outputMint,amount,maxAccounts,dexLabel}),
     {method:'GET',headers:{'x-api-key':key},
      signal:AbortSignal.timeout(Math.max(1,Math.min(7000,35000-(now()-start))))});
    if(!r.ok)result=await readBoundedBuildFailure(r);
    else{
     const raw=await r.json();
     result={...inspectAtomicBuild(raw,{owner,inputMint,outputMint,amount}),raw,
      http_status:200,provider_reason:null};
     if(result.verified&&dexLabel!==null&&raw.routePlan.some(x=>x.swapInfo.label!==dexLabel))
      result={...result,status:'ATOMIC_BUILD_VENUE_SCOPE_UNVERIFIED',verified:false};
    }
   }catch{result={status:'ATOMIC_BUILD_RESPONSE_UNAVAILABLE',verified:false,
    http_status:null,provider_reason:'NETWORK_OR_RESPONSE_UNAVAILABLE'};}
   report.build_attempts.push({stage,max_accounts:maxAccounts,profile,venue_restricted:dexLabel!==null,status:result.status,
    http_status:result.http_status,provider_reason:result.provider_reason});
   return result;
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
 const selectPair=(buy,sell,profile)=>{
  report.builds_verified=2;report.buy_build_status=buy.status;report.sell_build_status=sell.status;
  report.buy_expected_tokens_raw=buy.out_raw;report.buy_min_tokens_raw=buy.min_out_raw;
  report.sell_input_raw=buy.min_out_raw;report.sell_expected_lamports=sell.out_raw;
  report.sell_min_lamports=sell.min_out_raw;report.buy_funds_sell_scope='WITHIN_SAME_SIMULATION_ONLY';
  report.selected_route_profile=profile;
 };
 let buy,sell,price,initial,lastOversized=null,lastBuild=null;
 const profiles=[40,48,64].map(maxAccounts=>({maxAccounts,profile:'ACCOUNT_BUDGET_'+maxAccounts}));
 const appendVenueProfile=()=>{
  if(profiles.length!==3||!lastOversized)return;
  const dexLabel=commonEndpointVenue(lastOversized.buy,lastOversized.sell,mint);
  if(dexLabel)profiles.push({maxAccounts:48,profile:'COMMON_VENUE_48',dexLabel});
 };
 for(let i=0;i<profiles.length;i++){
  const profile=profiles[i],attempt={profile:profile.profile,max_accounts:profile.maxAccounts,
   venue_restricted:profile.dexLabel!=null,status:'NOT_COMPLETED',builds_verified:0};
  report.route_search_attempts.push(attempt);
  report.selected_route_profile=null;report.compiler_status=null;report.composition=null;
  for(const field of ['buy_build_status','sell_build_status','buy_expected_tokens_raw','buy_min_tokens_raw','sell_input_raw',
   'sell_expected_lamports','sell_min_lamports','buy_funds_sell_scope'])delete report[field];
  const candidateBuy=await build('BUY',WSOL,mint,spend,profile);
  report.builds_verified=0;report.buy_build_status=candidateBuy.status;
  if(!candidateBuy.verified){
   attempt.status=candidateBuy.status;lastBuild={stage:'BUY_BUILD',result:candidateBuy};
   if(candidateBuy.http_status===400&&candidateBuy.provider_reason==='NO_ROUTE_FOR_REQUEST'){
    if(i===2)appendVenueProfile();continue;
   }
   return buildBlocked('BUY_BUILD',candidateBuy);
  }
  report.builds_verified=1;attempt.builds_verified=1;
  report.buy_expected_tokens_raw=candidateBuy.out_raw;report.buy_min_tokens_raw=candidateBuy.min_out_raw;
  // Always derive SELL input from THIS candidate's BUY minimum, not a previous quote.
  const candidateSell=await build('SELL',mint,WSOL,candidateBuy.min_out_raw,profile);
  report.sell_build_status=candidateSell.status;
  if(!candidateSell.verified){
   attempt.status=candidateSell.status;lastBuild={stage:'SELL_BUILD',result:candidateSell};
   if(candidateSell.http_status===400&&candidateSell.provider_reason==='NO_ROUTE_FOR_REQUEST'){
    if(i===2)appendVenueProfile();continue;
   }
   return buildBlocked('SELL_BUILD',candidateSell);
  }
  attempt.builds_verified=2;selectPair(candidateBuy,candidateSell,profile.profile);
  if(!fresh())return stop('ATOMIC_BUILD_PAIR_STALE');
  const candidatePrice=BigInt(candidateBuy.price_micro_lamports)>BigInt(candidateSell.price_micro_lamports)?
   candidateBuy.price_micro_lamports:candidateSell.price_micro_lamports;
  try{initial=await compile({owner,buy:candidateBuy.raw,sell:candidateSell.raw,
   computeUnitLimit:1400000,computeUnitPrice:candidatePrice,rpc});}
  catch(error){
   const failure=classifyAtomicCompileFailure(error);
   attempt.status=failure.status;attempt.composition=failure.composition;
   if(!['ATOMIC_MESSAGE_ACCOUNT_LIMIT','ATOMIC_MESSAGE_SIZE_LIMIT'].includes(failure.status))
    return compileBlocked('MESSAGE_COMPILE',error);
   lastOversized={buy:candidateBuy,sell:candidateSell,profile:profile.profile,error};
   // At most one extra restricted profile after the three account budgets.
   if(i===2)appendVenueProfile();
   continue;
  }
  if(!validCompiled(initial,owner)){
   report.failed_stage='MESSAGE_COMPILE';return stop('ATOMIC_MESSAGE_AUTHORITY_OR_SIZE_UNVERIFIED');
  }
  attempt.status='ATOMIC_MESSAGE_COMPILED';attempt.composition=safeComposition(initial.composition);
  buy=candidateBuy;sell=candidateSell;price=candidatePrice;break;
 }
 if(!initial){
  if(lastOversized){
   selectPair(lastOversized.buy,lastOversized.sell,lastOversized.profile);
   const failure=classifyAtomicCompileFailure(lastOversized.error);
   report.failed_stage='COMPACT_ROUTE_SEARCH';report.compiler_status=failure.status;
   report.composition=failure.composition;report.route_search_exhausted=true;
   return stop('ATOMIC_COMPACT_ROUTES_EXHAUSTED');
  }
  return lastBuild?buildBlocked(lastBuild.stage,lastBuild.result):stop('ATOMIC_BUILD_PAIR_STALE');
 }
 if(!validCompiled(initial,owner)){
  report.failed_stage='MESSAGE_COMPILE';return stop('ATOMIC_MESSAGE_AUTHORITY_OR_SIZE_UNVERIFIED');
 }
 report.compiler_status='ATOMIC_MESSAGE_COMPILED';report.composition=safeComposition(initial.composition);
 report.message_built=true;
 if(!fresh())return stop('ATOMIC_MESSAGE_STALE');
 const params=(x,withAccounts=false)=>[x.transactionBase64,{encoding:'base64',commitment:'confirmed',
  sigVerify:false,replaceRecentBlockhash:true,innerInstructions:true,
  ...(withAccounts&&x.costPlan?.verified&&x.costPlan.destinations.length>0&&x.costPlan.destinations.length<=16?
   {accounts:{encoding:'base64',addresses:x.costPlan.destinations.map(d=>d.address)}}:{})}];
 const first=inspectSimulation(await rpc('simulateTransaction',params(initial)));
 report.simulation=first.status;
 if(!first.ok){report.failed_stage='INITIAL_SIMULATION';
  report.simulation_error=first.error_detail??null;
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
  rpc('simulateTransaction',params(final,true)),
  rpc('getFeeForMessage',[final.messageBase64,{commitment:'confirmed'}])]);
 const last=inspectSimulation(simRpc);report.simulation=last.status;
 if(!last.ok){report.failed_stage='FINAL_SIMULATION';
  report.simulation_error=last.error_detail??null;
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
 const costCache=new Map();
 const costRpc=(method,args)=>{
  const cacheKey=JSON.stringify([method,args]);
  if(!costCache.has(cacheKey)){
   if(costCache.size>=32)return Promise.resolve({error:{kind:'COST_RESEARCH_RPC_BUDGET_EXHAUSTED'}});
   costCache.set(cacheKey,rpc(method,args));
  }
  return costCache.get(cacheKey);
 };
 report.cash_audit=auditSimulationCash({context:final.cashContext,simulationRpc:simRpc,feeLamports:fee});
 // Optional component audit runs AFTER the original simulation/fee gates have
 // passed. Missing cost RPC data must not erase an already proven simulation.
 try{
  const results=await Promise.allSettled([
   researchAtomicCosts({plan:final.costPlan,rpc:costRpc,simulationRpc:simRpc,
    simulationSlot:last.slot,keyBytes:final.keyBytes,compileSizeProbe:final.compileToken2022SizeProbe}),
   isolatedSellResearch({owner,sell,inventory:report.initial_token_inventory,nativeLamports:report.native_sol.lamports,compile,rpc,costRpc,
    limit,simulationSlot:last.slot,fresh})]);
  report.cost_audit=results[0].status==='fulfilled'?results[0].value:
   {status:'ATOMIC_COST_DATA_UNVERIFIED',costsComplete:false,actual_paid:false};
  report.isolated_sell=results[1].status==='fulfilled'?results[1].value:
   {status:'ISOLATED_SELL_RESEARCH_UNAVAILABLE',standalone_sell_verified:false,costsComplete:false};
 }catch{report.cost_audit={status:'ATOMIC_COST_DATA_UNVERIFIED',costsComplete:false,
  actual_paid:false,standalone_sell_verified:false,gate_5_of_5:'OPEN'};}
 if(report.cost_audit?.ata_accounts?.total_conditional_ata_reserve_lamports!=null)
  report.cost_ledger.ata_rent='CONDITIONAL_TOP_LEVEL_ATA_RESERVES_ESTIMATED_NOT_PAID';
 if(report.cost_audit?.transfer_fees?.status==='NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS')
  report.cost_ledger.token_transfer_fee='NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS';
 if(report.isolated_sell?.fee_breakdown?.fee_reconciled)
  report.cost_ledger.standalone_sell_fee='ISOLATED_METIS_MESSAGE_NETWORK_FEE_ESTIMATED_NOT_ORDER_OR_COMPLETE_SELL_COST';
 report.cost_summary=summarizeMessageCosts({feeLamports:fee,costAudit:report.cost_audit,
  cashAudit:report.cash_audit,stakeLamports:spend,nativeLamports:report.native_sol.lamports});
 report.cost_research_rpc_requests=costCache.size;
 report.cost_ledger.native_vm_cash=report.cash_audit?.balances_reconciled?
  'SAME_VM_NATIVE_BALANCE_CHANGE_RECONCILED':'VM_BALANCE_EVIDENCE_UNAVAILABLE';
 report.cost_ledger.inner_native_movements=report.cash_audit?.trace_reconciled?
  'KNOWN_NATIVE_MOVEMENTS_RECONCILE_TO_VM':'INNER_MOVEMENT_TRACE_PARTIAL_OR_UNAVAILABLE';
 return stop('ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
}
