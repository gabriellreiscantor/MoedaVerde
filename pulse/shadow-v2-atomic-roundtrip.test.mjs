import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as sdk from '@solana/web3.js';
import {researchAtomicRoundtrip,inspectAtomicBuild,makeAtomicBuildUrl,classifyAtomicBuildFailure,
 atomicCompileError,classifyAtomicCompileFailure,JUPITER_SWAP_PROGRAM}
 from '../supabase/functions/pulse-independent-quote/v2-atomic-roundtrip-research.mjs';
import {createAtomicCompiler,createToken2022SizeProbe} from '../supabase/functions/pulse-independent-quote/v2-atomic-roundtrip-compiler.mjs';
import {WSOL} from '../supabase/functions/pulse-independent-quote/quote-guard.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v';
const mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const other=new sdk.PublicKey(new Uint8Array(32).fill(3)).toBase58();
const wrap=value=>({result:{context:{slot:123},value}});
function build(inputMint,outputMint,amount){
 const buy=inputMint===WSOL;
 const price=sdk.ComputeBudgetProgram.setComputeUnitPrice({microLamports:2000});
 return {inputMint,outputMint,inAmount:amount,outAmount:buy?'20000000':'9700000',
  otherAmountThreshold:buy?'19800000':'9600000',swapMode:'ExactIn',slippageBps:100,
  transactionVersion:0,routePlan:[{swapInfo:{ammKey:other}}],setupInstructions:[],otherInstructions:[],
  computeBudgetInstructions:[{programId:price.programId.toBase58(),accounts:[],data:Buffer.from(price.data).toString('base64')}],
  swapInstruction:{programId:JUPITER_SWAP_PROGRAM,accounts:[{pubkey:owner,isSigner:true,isWritable:true}],data:'AQ=='},
  cleanupInstruction:null,tipInstruction:null,addressesByLookupTableAddress:{},
  blockhashWithMetadata:{blockhash:Array(32).fill(7),lastValidBlockHeight:1000}};
}
function environment(options={}){
 const calls=[],messages=[],isolatedMessages=[];
 const fetcher=async(url,opts)=>{
  if(opts.method==='GET'){
   const u=new URL(url);calls.push({method:'build',url:u});
   assert.equal(u.origin,'https://api.jup.ag');assert.equal(u.pathname,'/swap/v2/build');
   assert.equal(u.searchParams.get('taker'),owner);assert.equal(u.searchParams.has('tipAmount'),false);
   const response=options.respondBuild?.(u);
   if(response)return response;
   if(options.http||options.rejectCompact&&['40','48'].includes(u.searchParams.get('maxAccounts')))
    return new Response(options.errorBody??JSON.stringify({error:'No routes found'}),
     {status:options.http??400,headers:options.errorHeaders??{}});
   const b=build(u.searchParams.get('inputMint'),u.searchParams.get('outputMint'),u.searchParams.get('amount'));
   options.editBuild?.(b,u);
   return {ok:true,json:async()=>b};
  }
  const b=JSON.parse(opts.body);calls.push(b);
  if(options.costHttp&&['getMultipleAccounts','getEpochInfo','getMinimumBalanceForRentExemption'].includes(b.method))
   return new Response('{}',{status:options.costHttp});
  let result;
  const costResult=options.costRpc?.(b);
  if(costResult!==undefined)result=costResult;
  else if(b.method==='getBalance')result=options.native??wrap(50000000);
  else if(b.method==='getTokenAccountsByOwner')result=options.inventory??wrap([]);
  else if(b.method==='simulateTransaction'){
   assert.equal(b.params[1].sigVerify,false);assert.equal(b.params[1].replaceRecentBlockhash,true);
   const tx=sdk.VersionedTransaction.deserialize(Buffer.from(b.params[0],'base64'));
   assert.equal(tx.signatures.every(s=>s.every(n=>n===0)),true);assert.equal(tx.message.header.numRequiredSignatures,1);
   const swaps=tx.message.compiledInstructions.filter(ix=>tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58()===JUPITER_SWAP_PROGRAM);
   assert.ok([1,2].includes(swaps.length));
   if(swaps.length===1){
    isolatedMessages.push(tx);result=options.isolatedSimulation??options.simulationForMessage?.(tx,1)??wrap({err:{InstructionError:[2,{Custom:1}]},unitsConsumed:10000});
   }else{messages.push(tx);result=options.simulation??options.simulationForMessage?.(tx,2)??wrap({err:null,unitsConsumed:200000});}
  }else if(b.method==='getFeeForMessage'){
   const message=sdk.VersionedMessage.deserialize(Buffer.from(b.params[0],'base64'));
   const swaps=message.compiledInstructions.filter(ix=>message.staticAccountKeys[ix.programIdIndex]?.toBase58()===JUPITER_SWAP_PROGRAM);
   result=swaps.length===1?(options.isolatedFee??options.fee??wrap(5480)):(options.fee??wrap(5480));
  }
  else if(b.method==='getMultipleAccounts')result=options.lookups??{error:{code:-1}};
  else throw Error('Forbidden RPC method '+b.method);
  return {ok:true,json:async()=>result};
 };
 return {fetcher,calls,messages,isolatedMessages};
}
const run=async(options={},extra={})=>{
 const env=environment(options);
 const report=await researchAtomicRoundtrip({owner,mint,stakeSol:0.01,key:'fixture-key',
  endpoint:'https://rpc.example',fetcher:env.fetcher,compile:createAtomicCompiler(sdk),...extra});
 return {report,...env};
};
test('real pinned SDK composes two unsigned swaps and re-simulates with measured CU budget',async()=>{
 const {report,calls,messages}=await run();
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.builds_verified,2);assert.equal(report.sell_input_raw,'19800000');
 assert.equal(report.initial_token_inventory.token_raw,'0');assert.equal(report.rpc_fee_lamports,'5480');
 assert.equal(report.fee_breakdown.fee_reconciled,true);assert.equal(report.fee_breakdown.calculated_priority_lamports,'480');
 assert.equal(report.message_meta.compute_unit_limit,240000);assert.equal(messages.length,2);
 const builds=calls.filter(x=>x.method==='build');
 assert.equal(builds[1].url.searchParams.get('amount'),report.buy_min_tokens_raw);
 for(const flag of ['standalone_sell_verified','order_meta_aggregator_costs_verified','token_inventory_persisted',
  'costsComplete','fillVerified','approvedForTrading','trade_executed','signed','broadcast','executable'])assert.equal(report[flag],false);
 assert.equal(report.gate_5_of_5,'OPEN');assert.equal(report.cost_coverage,'PARTIAL');
 assert.equal(report.cost_ledger.ata_rent,'CONDITIONAL_TOP_LEVEL_ATA_RESERVES_ESTIMATED_NOT_PAID');
 for(const secret of [owner,mint,other,'fixture-key'])assert.equal(JSON.stringify(report).includes(secret),false);
});
test('isolated SELL estimates its own one-swap message fee without borrowing the atomic fee or inventory',async()=>{
 const {report,calls,isolatedMessages}=await run({fee:wrap(5960),isolatedFee:wrap(5480),editBuild:b=>{
  if(b.inputMint===WSOL){
   const price=sdk.ComputeBudgetProgram.setComputeUnitPrice({microLamports:4000});
   b.computeBudgetInstructions[0].data=Buffer.from(price.data).toString('base64');
  }
 }});
 const sell=report.isolated_sell;
 assert.equal(report.rpc_fee_lamports,'5960');assert.equal(sell.rpc_fee_lamports,'5480');
 assert.equal(sell.status,'ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED');
 assert.equal(sell.inventory_condition,'BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY');
 assert.equal(sell.scope,'SINGLE_METIS_BUILD_SELL_MESSAGE_NOT_ORDER');
 assert.equal(sell.amount_basis,'MINIMUM_BUY_OUTPUT_FROM_ATOMIC_QUOTE_NOT_ONCHAIN_HOLDINGS');
 assert.equal(sell.fee_breakdown.fee_reconciled,true);
 assert.equal(sell.fee_breakdown.calculated_priority_lamports,'480');
 assert.equal(sell.fee_breakdown.used_compute_units,null);
 assert.equal(sell.message_meta.swaps,1);assert.equal(isolatedMessages.length,1);
 assert.equal(sell.message_meta.compute_unit_limit,report.message_meta.compute_unit_limit);
 assert.equal(sell.compute_budget_basis,'ATOMIC_MEASURED_LIMIT_WITH_SELL_BUILD_UNIT_PRICE');
 assert.equal(isolatedMessages[0].message.staticAccountKeys[0].toBase58(),owner);
 assert.equal(calls.filter(x=>x.method==='build').length,2);
 assert.ok(report.cost_ledger.standalone_sell_fee.includes('NOT_ORDER_OR_COMPLETE_SELL_COST'));
 for(const call of calls.filter(x=>x.method==='simulateTransaction')){
  assert.equal(call.params.length,2);
  assert.ok(Object.keys(call.params[1]).every(x=>['encoding','commitment','sigVerify',
   'replaceRecentBlockhash','innerInstructions','accounts'].includes(x)));
  assert.equal(call.params[1].sigVerify,false);
  if(call.params[1].accounts)assert.deepEqual(Object.keys(call.params[1].accounts).sort(),['addresses','encoding']);
 }
 assert.equal(calls.some(x=>/send|submit|execute/i.test(x.method)),false);
 for(const flag of ['standalone_sell_verified','order_meta_aggregator_costs_verified',
  'approvedForTrading','costsComplete','fillVerified','signed','broadcast'])assert.equal(sell[flag],false);
});
test('an unexpected isolated simulation success never turns a proven zero snapshot into owned tokens',async()=>{
 const {report}=await run({isolatedSimulation:wrap({err:null,unitsConsumed:100000})});
 assert.equal(report.isolated_sell.status,'ISOLATED_SELL_INVENTORY_SNAPSHOTS_REQUIRE_REVIEW');
 assert.equal(report.isolated_sell.inventory_condition,'BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY');
 assert.equal(report.isolated_sell.standalone_sell_verified,false);
 assert.equal(report.isolated_sell.approvedForTrading,false);
 assert.equal(report.token_inventory_persisted,false);assert.equal(report.gate_5_of_5,'OPEN');
});
test('isolated SELL compiler and RPC failures preserve the proven atomic message',async()=>{
 const compiler=createAtomicCompiler(sdk);
 compiler.isolatedSell=async()=>{throw atomicCompileError('ATOMIC_MESSAGE_SIZE_LIMIT',{transaction_bytes:1400});};
 const failed=await run({}, {compile:compiler});
 assert.equal(failed.report.isolated_sell.status,'ATOMIC_MESSAGE_SIZE_LIMIT');
 assert.equal(failed.isolatedMessages.length,0);
 for(const options of [{isolatedFee:{error:{code:429,message:owner}}},
  {isolatedFee:wrap(6000)},{isolatedFee:{result:{context:{slot:150},value:5480}}}]){
  const {report}=await run(options);
  assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
  assert.equal(report.rpc_fee_lamports,'5480');
  assert.equal(report.isolated_sell.status,'ISOLATED_SELL_FEE_UNVERIFIED_EXECUTION_BLOCKED');
  assert.equal(report.cost_ledger.standalone_sell_fee,'NOT_MEASURED');
  assert.equal(report.costsComplete,false);assert.equal(JSON.stringify(report).includes(owner),false);
 }
 assert.equal(failed.report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
});
test('isolated SELL error details remain sanitized and unavailable simulation is not a successful SELL',async()=>{
 for(const err of [{InstructionError:[2,{Custom:1}]},owner]){
  const {report}=await run({isolatedSimulation:wrap({err,unitsConsumed:10000})});
  const sell=report.isolated_sell;
  assert.equal(sell.simulated_compute_scope,'FAILED_OR_UNAVAILABLE_SIMULATION_NOT_SUCCESSFUL_SELL_CU');
  assert.equal(sell.fee_breakdown.used_compute_units,null);
  assert.equal(JSON.stringify(sell).includes(owner),false);
  assert.equal(sell.standalone_sell_verified,false);
 }
 const unavailable=await run({isolatedSimulation:{error:{code:429,message:owner}}});
 assert.equal(unavailable.report.isolated_sell.simulation,'ATOMIC_SIMULATION_UNAVAILABLE');
 assert.equal(unavailable.report.isolated_sell.fee_breakdown.used_compute_units,null);
});
test('default compiler cannot be switched to single SELL through a caller option',async()=>{
 const compile=createAtomicCompiler(sdk),buy=build(WSOL,mint,'10000000'),sell=build(mint,WSOL,'19800000');
 const params={owner,buy,sell,computeUnitLimit:240000,computeUnitPrice:'2000',rpc:async()=>null};
 const atomic=await compile({...params,singleSell:true});
 const isolated=await compile.isolatedSell({...params,singleSell:false});
 assert.equal(atomic.swapCount,2);assert.equal(isolated.swapCount,1);
 assert.equal(atomic.allSignaturesZero,true);assert.equal(isolated.allSignaturesZero,true);
 assert.equal(atomic.requiredSignatures,1);assert.equal(isolated.requiredSignatures,1);
});
test('SDK size probe contains exactly one fixed readonly token-program getter and zero signatures',()=>{
 const probe=createToken2022SizeProbe(sdk,{owner,mint});
 const tx=sdk.VersionedTransaction.deserialize(Buffer.from(probe.transactionBase64,'base64'));
 assert.equal(tx.message.compiledInstructions.length,1);
 assert.equal(tx.message.header.numRequiredSignatures,1);
 assert.equal(tx.signatures.every(s=>s.every(n=>n===0)),true);
 const decoded=sdk.TransactionMessage.decompile(tx.message).instructions[0];
 assert.equal(decoded.programId.toBase58(),'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
 assert.deepEqual([...decoded.data],[21,7,0]);assert.equal(decoded.keys.length,1);
 assert.equal(decoded.keys[0].pubkey.toBase58(),mint);
 assert.equal(decoded.keys[0].isSigner,false);assert.equal(decoded.keys[0].isWritable,false);
 assert.equal(tx.message.staticAccountKeys[0].toBase58(),owner);
 assert.throws(()=>createToken2022SizeProbe(sdk,{owner,mint:owner}));
});
test('atomic SDK adapter supplies the getter only for unknown Token-2022 ATA sizes',async()=>{
 const token='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ataProgram='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
 const address=sdk.PublicKey.findProgramAddressSync([new sdk.PublicKey(owner).toBytes(),
  new sdk.PublicKey(token).toBytes(),new sdk.PublicKey(mint).toBytes()],new sdk.PublicKey(ataProgram))[0].toBase58();
 let probes=0;
 const {report,calls}=await run({editBuild:b=>{
  b.routePlan[0].swapInfo={ammKey:other,inputMint:b.inputMint,outputMint:b.outputMint};
  b.setupInstructions=[{programId:ataProgram,data:'AQ==',accounts:[owner,address,owner,mint,
   '11111111111111111111111111111111',token].map((pubkey,i)=>({pubkey,isSigner:false,isWritable:i<2}))}];
 },costRpc:b=>{
  if(b.method==='simulateTransaction'){
   const tx=sdk.VersionedTransaction.deserialize(Buffer.from(b.params[0],'base64'));
   if(tx.message.compiledInstructions.length!==1)return;
   const ix=sdk.TransactionMessage.decompile(tx.message).instructions[0];
   assert.equal(ix.programId.toBase58(),token);assert.deepEqual([...ix.data],[21,7,0]);
   assert.equal(b.params[1].minContextSlot,123);assert.equal(b.params[1].sigVerify,false);
   assert.equal(b.params[1].replaceRecentBlockhash,true);assert.equal(b.params[1].accounts,undefined);
   probes++;const bytes=Buffer.alloc(8);bytes.writeBigUInt64LE(174n);
   return wrap({err:null,unitsConsumed:1500,returnData:{programId:token,data:[bytes.toString('base64'),'base64']}});
  }
  if(b.method==='getEpochInfo')return {result:{epoch:100,absoluteSlot:123}};
  if(b.method==='getMinimumBalanceForRentExemption')return {result:222222};
  if(b.method==='getMultipleAccounts'){
   if(b.params[0][0]===address)return wrap([null]);
   return wrap(b.params[0].map(m=>{
    const bytes=Buffer.alloc(m===mint?203:82);bytes[44]=6;bytes[45]=1;
    if(m===mint){bytes[165]=1;bytes.writeUInt16LE(26,166);bytes.writeUInt16LE(33,168);}
    return {owner:m===mint?token:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
     executable:false,lamports:333333,data:[bytes.toString('base64'),'base64']};
   }));
  }
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.cost_audit.status,'ATOMIC_COST_SCOPE_ESTIMATED');assert.equal(probes,1);
 assert.equal(report.cost_audit.ata_accounts.total_conditional_ata_reserve_lamports,'222222');
 assert.equal(report.cost_audit.diagnostics.mint_sizes[1].size_bytes,174);
 assert.equal(calls.filter(x=>x.method==='build').length,2);
 assert.equal(report.costsComplete,false);assert.equal(report.approvedForTrading,false);
});
test('selected SDK message drives unique ATA reserve reads and final simulated account requests',async()=>{
 const legacy='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ataProgram='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
 const derive=(m,p)=>sdk.PublicKey.findProgramAddressSync([new sdk.PublicKey(owner).toBytes(),
  new sdk.PublicKey(p).toBytes(),new sdk.PublicKey(m).toBytes()],new sdk.PublicKey(ataProgram))[0].toBase58();
 const addresses=[derive(WSOL,legacy),derive(mint,token2022)];
 const {report,calls}=await run({editBuild:b=>{
  b.routePlan[0].swapInfo={ammKey:other,inputMint:b.inputMint,outputMint:b.outputMint};
  b.setupInstructions=[[WSOL,legacy],[mint,token2022]].map(([m,p])=>({programId:ataProgram,data:'AQ==',
   accounts:[owner,derive(m,p),owner,m,'11111111111111111111111111111111',p]
    .map((pubkey,i)=>({pubkey,isSigner:false,isWritable:i<2}))}));
 },costRpc:b=>{
  if(b.method==='getEpochInfo')return {result:{epoch:100,absoluteSlot:123}};
  if(b.method==='getMinimumBalanceForRentExemption')return {result:b.params[0]===165?111111:222222};
  if(b.method==='getMultipleAccounts'){
   if(b.params[0].includes(addresses[0]))return wrap([null,null]);
   return wrap(b.params[0].map(m=>{
    const bytes=Buffer.alloc(82);bytes[44]=6;bytes[45]=1;
    return {owner:m===WSOL?legacy:token2022,executable:false,lamports:333333,
     data:[bytes.toString('base64'),'base64']};
   }));
  }
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.cost_audit.status,'ATOMIC_COST_SCOPE_ESTIMATED');
 assert.equal(report.cost_audit.ata_accounts.total_conditional_ata_reserve_lamports,'333333');
 assert.equal(report.cost_audit.ata_accounts.duplicate_idempotent_calls,2);
 assert.equal(report.cost_audit.lifecycle.gross_rent_funding_lamports,'333333');
 assert.equal(report.cost_audit.transfer_fees.status,'NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS');
 assert.equal(report.isolated_sell.rent_assessed,true);
 assert.equal(report.isolated_sell.cost_audit.ata_accounts.total_conditional_ata_reserve_lamports,'333333');
 assert.equal(report.isolated_sell.cost_summary.stake_plus_network_and_conditional_rent_lamports,'338813');
 assert.equal(report.isolated_sell.cost_summary.required_token_input_is_excluded_from_native_budget,true);
 assert.equal(report.isolated_sell.cash_audit.status,'VM_CASH_FAILED_SIMULATION_NOT_A_COMPLETED_SELL');
 assert.equal(report.isolated_sell.standalone_sell_verified,false);
 assert.equal(calls.filter(x=>x.method==='getMinimumBalanceForRentExemption').length,2);
 assert.equal(calls.filter(x=>x.method==='getEpochInfo').length,1);
 const simulations=calls.filter(x=>x.method==='simulateTransaction');
 assert.equal(simulations[0].params[1].accounts,undefined);
 assert.deepEqual(simulations[1].params[1].accounts.addresses,addresses);
 assert.equal(report.rpc_fee_lamports,'5480');assert.equal(report.costsComplete,false);
 for(const key of [owner,mint,WSOL,...addresses])assert.equal(JSON.stringify(report).includes(key),false);
});
test('cost RPC unavailability preserves the already verified simulation and message fee',async()=>{
 const {report,calls}=await run({costRpc:b=>['getMultipleAccounts','getEpochInfo',
  'getMinimumBalanceForRentExemption'].includes(b.method)?{error:{code:429}}:undefined});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.rpc_fee_lamports,'5480');assert.equal(report.simulation,'SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.cost_audit.status,'ATOMIC_COST_SCOPE_PARTIAL');
 assert.equal(report.cost_audit.transfer_fees.status,'ROUTE_MINT_FEE_COVERAGE_INCOMPLETE');
 assert.equal(report.costsComplete,false);assert.equal(calls.filter(x=>x.method==='simulateTransaction').length,3);
 assert.equal(report.isolated_sell.cost_audit.status,'ATOMIC_COST_SCOPE_PARTIAL');
 assert.equal(report.isolated_sell.rpc_fee_lamports,'5480');
 assert.equal(report.isolated_sell.rent_assessed,true); // this fixture has no explicit ATA calls
 assert.equal(report.isolated_sell.cost_audit.ata_accounts.total_conditional_ata_reserve_lamports,'0');
});
test('root laboratory uses same-VM balances and keeps failed isolated SELL outside the execution ledger',async()=>{
 const {report}=await run({simulationForMessage:(tx,swaps)=>{
  if(swaps===1)return wrap({err:{InstructionError:[2,{Custom:6025}]},unitsConsumed:10000});
  const instructions=sdk.TransactionMessage.decompile(tx.message).instructions;
  const limit=instructions.find(x=>x.programId.toBase58()==='ComputeBudget111111111111111111111111111111'&&x.data[0]===2).data.readUInt32LE(1);
  const fee=5000+Math.ceil(limit*2000/1000000);
  const pre=tx.message.staticAccountKeys.map((x,i)=>i===0?50000000:1),post=[...pre];post[0]-=fee;
  return wrap({err:null,unitsConsumed:200000,fee,preBalances:pre,postBalances:post,
   preTokenBalances:[],postTokenBalances:[],innerInstructions:[],loadedAddresses:{writable:[],readonly:[]}});
 }});
 assert.equal(report.cash_audit.balances_reconciled,true);assert.equal(report.cash_audit.trace_reconciled,true);
 assert.equal(report.cost_summary.vm_owner_cash_debit_lamports,'5480');
 assert.equal(report.cost_summary.stake_plus_network_and_conditional_rent_lamports,'10005480');
 assert.equal(report.cost_summary.isolated_sell_fee_added_to_atomic_fee,false);
 assert.equal(report.isolated_sell.cash_audit.balances_reconciled,false);
 assert.equal(report.isolated_sell.cash_audit.owner_native_cash_debit_lamports,null);
 assert.equal(report.gate_5_of_5,'OPEN');assert.equal(report.costsComplete,false);
});
test('RPC HTTP rejection survives sanitization as a cost diagnostic without discarding atomic proof',async()=>{
 const ataProgram='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  legacy='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
 const address=sdk.PublicKey.findProgramAddressSync([new sdk.PublicKey(owner).toBytes(),
  new sdk.PublicKey(legacy).toBytes(),new sdk.PublicKey(WSOL).toBytes()],new sdk.PublicKey(ataProgram))[0].toBase58();
 const {report}=await run({costHttp:429,editBuild:b=>{
  b.setupInstructions=[{programId:ataProgram,data:'AQ==',accounts:[owner,address,owner,WSOL,
   '11111111111111111111111111111111',legacy].map((pubkey,i)=>({pubkey,isSigner:false,isWritable:i<2}))}];
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.cost_audit.diagnostics.ata_rpc_status,'RPC_ERROR');
 assert.equal(report.cost_audit.diagnostics.ata_rpc_http_status,429);
 assert.equal(report.cost_audit.diagnostics.mint_rpc_http_status,429);
 assert.equal(report.cost_audit.diagnostics.ata_rpc_error_code,null);
 assert.equal(report.cost_audit.lifecycle,null);assert.equal(report.rpc_fee_lamports,'5480');
 for(const key of [owner,mint,address])assert.equal(JSON.stringify(report).includes(key),false);
});
test('invalid inputs and low or unknown SOL stop before asking Jupiter for a build',async()=>{
 for(const extra of [{owner:WSOL},{mint:WSOL},{stakeSol:0.05},{owner:mint}]){
  const {calls}=await run({},extra);assert.equal(calls.length,0);
 }
 for(const native of [wrap(9999999),{error:{code:429}},wrap(null)]){
  const {report,calls}=await run({native});assert.notEqual(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
  assert.equal(calls.some(x=>x.method==='build'),false);
 }
});
test('missing token read is unknown and existing tokens are routed to standalone research',async()=>{
 for(const inventory of [{error:{code:429}},wrap([{pubkey:other,account:{executable:false,
  owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{type:'account',
   info:{owner,mint,state:'initialized',tokenAmount:{amount:'1',decimals:6}}}}}}])]){
  const {report,calls}=await run({inventory});
  assert.equal(calls.some(x=>x.method==='build'),false);assert.equal(report.message_built,false);
 }
});
test('wrong amount, mint, threshold, version, signature authority and swap program block composition',async()=>{
 const edits=[b=>b.inAmount='2',b=>b.outputMint=other,b=>b.otherAmountThreshold='999999999',
  b=>b.slippageBps=500,b=>b.transactionVersion=1,b=>b.swapInstruction.programId=owner,
  b=>b.swapInstruction.accounts[0].pubkey=other,b=>b.tipInstruction=b.swapInstruction];
 for(const editBuild of edits){
  const {report,calls}=await run({editBuild});assert.equal(report.message_built,false);
  assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
 }
 const b=build(WSOL,mint,'10000000');b.computeBudgetInstructions[0].data='AgEAAAA=';
 assert.equal(inspectAtomicBuild(b,{owner,inputMint:WSOL,outputMint:mint,amount:'10000000'}).verified,false);
});
test('HTTP, stale build, malformed CU and simulation error stay classified without claiming execution',async()=>{
 const http=await run({http:429});assert.equal(http.report.status,'V2_PROVIDER_RATE_LIMITED');
 const failed=await run({simulation:wrap({err:{InstructionError:[3,{Custom:6024}]},unitsConsumed:1})});
 assert.equal(failed.report.status,'ATOMIC_SIMULATION_RPC_ERROR');assert.equal(failed.report.failed_instruction,3);
 assert.equal(failed.report.failed_stage,'INITIAL_SIMULATION');
 assert.deepEqual(failed.report.simulation_error,{kind:'INSTRUCTION_ERROR',instruction_index:3,
  error_name:'Custom',custom_code:6024});
 assert.equal(failed.calls.some(x=>x.method==='getFeeForMessage'),false);
 const cu=await run({simulation:wrap({err:null,unitsConsumed:null})});
 assert.equal(cu.report.status,'ATOMIC_SIMULATION_COMPUTE_UNVERIFIED');
 const stale=await run({}, {now:(()=>{let n=0;return ()=>n++<4?0:40000;})()});
 assert.notEqual(stale.report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(stale.report.costsComplete,false);
});
test('explicit 400 No routes found tries intermediate budgets before the bounded 64-account profile',async()=>{
 const {report,calls}=await run({rejectCompact:true});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.deepEqual(calls.filter(x=>x.method==='build').map(x=>x.url.searchParams.get('maxAccounts')),
  ['40','48','64','64']);
 assert.equal(report.build_attempts.length,4);
 assert.equal(report.build_attempts[0].provider_reason,'NO_ROUTE_FOR_REQUEST');
 assert.equal(report.build_attempts[3].stage,'SELL');
 assert.equal(report.selected_route_profile,'ACCOUNT_BUDGET_64');
 assert.equal(report.standalone_sell_verified,false);assert.equal(report.costsComplete,false);
});
test('persistent no-route records BUY stage and sanitized HTTP cause without simulating',async()=>{
 const {report,calls}=await run({http:400});
 assert.equal(report.status,'ATOMIC_BUILD_NO_ROUTE_FOR_REQUEST');
 assert.equal(report.failed_stage,'BUY_BUILD');assert.equal(report.provider_http_status,400);
 assert.equal(report.provider_reason,'NO_ROUTE_FOR_REQUEST');assert.equal(report.build_attempts.length,3);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
 assert.equal(report.builds_verified,0);
});
test('auth, rate, server, ambiguous and parameter failures are not retried',async()=>{
 for(const [http,errorBody] of [[401,'{"error":"No routes found"}'],[429,'{}'],[500,'{}'],
  [400,'{"error":"Invalid taker '+owner+'"}'],[400,'{"error":"other '+owner+'"}'],[404,'{}']]){
  const {report,calls}=await run({http,errorBody});
  assert.equal(calls.filter(x=>x.method==='build').length,1);
  assert.equal(JSON.stringify(report).includes(owner),false);
  assert.equal(report.message_built,false);
 }
});
test('provider classifier never returns raw addresses, keys, text or unsupported claims',()=>{
 const a=classifyAtomicBuildFailure(400,{error:'Invalid taker '+owner,secret:'fixture-key'});
 assert.equal(a.provider_reason,'PARAMETERS_REJECTED');assert.equal(JSON.stringify(a).includes(owner),false);
 assert.equal(JSON.stringify(a).includes('fixture-key'),false);
 const b=classifyAtomicBuildFailure(400,{error:'Insufficient funds'});
 assert.equal(b.provider_reason,'INPUT_OR_FEE_FUNDING_REJECTED');
 const c=classifyAtomicBuildFailure(400,{error:'Token '+mint+' is not routable'});
 assert.equal(c.provider_reason,'UNVERIFIED_ERROR_BODY');
 assert.equal(makeAtomicBuildUrl({owner,inputMint:WSOL,outputMint:mint,amount:'1',maxAccounts:63}),null);
 assert.equal(makeAtomicBuildUrl({owner,inputMint:WSOL,outputMint:mint,amount:'1',dexLabel:'Pump.fun Amm,other'}),null);
});
test('oversized or malformed provider error bodies remain unknown without fallback',async()=>{
 for(const errorBody of ['x'.repeat(4097),'<html>error</html>']){
  const {report,calls}=await run({http:400,errorBody});
  assert.equal(report.provider_reason,'UNVERIFIED_ERROR_BODY');
  assert.equal(calls.filter(x=>x.method==='build').length,1);
 }
});
test('missing, mismatched or incomparable message fees never reconcile',async()=>{
 for(const fee of [wrap(null),wrap(6000),{result:{context:{slot:150},value:5480}}]){
  const {report}=await run({fee});assert.notEqual(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
  assert.equal(report.standalone_sell_verified,false);assert.equal(report.approvedForTrading,false);
 }
});
test('ALT ownership is verified by RPC, not invented from Jupiter mappings',async()=>{
 const {report,calls}=await run({editBuild:b=>{b.addressesByLookupTableAddress={[other]:[owner]};},
  lookups:wrap([{owner:'11111111111111111111111111111111',executable:false,data:['AA==','base64']}])});
 assert.equal(report.status,'ATOMIC_LOOKUP_ACCOUNT_UNVERIFIED');
 assert.equal(report.failed_stage,'MESSAGE_COMPILE');
 assert.equal(report.composition.lookup_tables_requested,1);
 assert.equal(calls.some(x=>x.method==='getMultipleAccounts'),true);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
});
test('real SDK resolves and reuses a valid on-chain ALT for both compilations',async()=>{
 const table=new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58();
 const {report,calls,messages}=await run({editBuild:b=>{
  b.addressesByLookupTableAddress={[table]:[other,mint]};
  b.swapInstruction.accounts.push({pubkey:other,isSigner:false,isWritable:true},
   {pubkey:mint,isSigner:false,isWritable:false});
 },lookups:lookupFixture([other,mint])});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(calls.filter(x=>x.method==='getMultipleAccounts'&&x.params[0].includes(table)).length,1);
 assert.equal(messages.every(tx=>tx.message.addressTableLookups.length===1),true);
 assert.equal(report.composition.transaction_bytes,Buffer.from(messages[1].serialize()).length);
});
function lookupFixture(addresses,{deactivated=false,extendedSlot=100}={}){
 const bytes=Buffer.alloc(56+addresses.length*32);bytes.writeUInt32LE(1,0);
 bytes.writeBigUInt64LE(deactivated?100n:18446744073709551615n,4);
 bytes.writeBigUInt64LE(BigInt(extendedSlot),12);
 addresses.forEach((key,i)=>new sdk.PublicKey(key).toBuffer().copy(bytes,56+i*32));
 return wrap([{owner:'AddressLookupTab1e1111111111111111111111111',executable:false,
  data:[bytes.toString('base64'),'base64']}]);
}
test('repeated metas above 64 are accepted when the compiled message has few unique accounts',async()=>{
 const {report,messages}=await run({editBuild:b=>{
  b.swapInstruction.accounts=Array.from({length:65},()=>({pubkey:owner,isSigner:true,isWritable:true}));
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.composition.total_accounts,3);
 assert.equal(messages[0].message.compiledInstructions[2].accountKeyIndexes.length,65);
 assert.equal(report.composition.transaction_bytes,messages[1].serialize().length);
});
test('compatible ALT prefix growth is reconciled against the real RPC account and cached',async()=>{
 const table=new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58();
 const {report,calls,messages}=await run({editBuild:b=>{
  b.addressesByLookupTableAddress={[table]:b.inputMint===WSOL?[other]:[other,mint]};
  b.swapInstruction.accounts.push({pubkey:other,isSigner:false,isWritable:true},
   {pubkey:mint,isSigner:false,isWritable:false});
 },lookups:lookupFixture([other,mint])});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.composition.lookup_tables_verified,1);
 assert.equal(calls.filter(x=>x.method==='getMultipleAccounts'&&x.params[0].includes(table)).length,1);
 assert.equal(messages.every(x=>x.message.addressTableLookups[0].readonlyIndexes.includes(1)),true);
});
test('conflicting ALT indexes, missing data, deactivation and warming state keep distinct failures',async()=>{
 const table=new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58();
 const cases=[
  {lookups:{error:{code:429}},status:'ATOMIC_LOOKUP_RPC_UNVERIFIED'},
  {lookups:wrap([{owner:'AddressLookupTab1e1111111111111111111111111',executable:false,
   data:['AA==','base64']}]),status:'ATOMIC_LOOKUP_DATA_UNVERIFIED'},
  {lookups:lookupFixture([mint]),status:'ATOMIC_LOOKUP_CONTENTS_UNVERIFIED'},
  {lookups:lookupFixture([other],{deactivated:true}),status:'ATOMIC_LOOKUP_STATE_UNVERIFIED'},
  {lookups:lookupFixture([other],{extendedSlot:123}),status:'ATOMIC_LOOKUP_STATE_UNVERIFIED'},
  {lookups:lookupFixture([other]),conflict:true,status:'ATOMIC_LOOKUP_SNAPSHOTS_CONFLICT'}];
 for(const c of cases){
  const {report,calls}=await run({lookups:c.lookups,editBuild:b=>{
   b.addressesByLookupTableAddress={[table]:[c.conflict&&b.inputMint!==WSOL?mint:other]};
  }});
  assert.equal(report.status,c.status);assert.equal(report.failed_stage,'MESSAGE_COMPILE');
  assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
  assert.equal(JSON.stringify(report).includes(table),false);
 }
});
test('oversized v0 message reports calculated bytes before fixed SDK buffer serialization',async()=>{
 const {report,calls}=await run({editBuild:b=>{
  b.otherInstructions=Array.from({length:5},()=>({...b.swapInstruction,programId:other,
   data:Buffer.alloc(256).toString('base64')}));
 }});
 assert.equal(report.status,'ATOMIC_COMPACT_ROUTES_EXHAUSTED');assert.equal(report.builds_verified,2);
 assert.equal(report.compiler_status,'ATOMIC_MESSAGE_SIZE_LIMIT');
 assert.equal(report.failed_stage,'COMPACT_ROUTE_SEARCH');assert.equal(report.composition.total_accounts,4);
 assert.ok(report.composition.transaction_bytes>1232);assert.equal(report.composition.transaction_byte_limit,1232);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
 assert.equal(report.rpc_fee_lamports,null);
});
test('combined unique-account limit stays enforced even if ALT compression fits the byte limit',async()=>{
 const table=new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58();
 const addresses=Array.from({length:65},(_,i)=>{
  const bytes=new Uint8Array(32);new DataView(bytes.buffer).setUint32(0,i+1000,true);
  return new sdk.PublicKey(bytes).toBase58();
 });
 const {report,calls}=await run({editBuild:b=>{
  b.addressesByLookupTableAddress={[table]:addresses};
  b.swapInstruction.accounts.push(...(b.inputMint===WSOL?addresses.slice(0,35):addresses.slice(35))
   .map(pubkey=>({pubkey,isSigner:false,isWritable:true})));
 },lookups:lookupFixture(addresses)});
 assert.equal(report.status,'ATOMIC_COMPACT_ROUTES_EXHAUSTED');assert.equal(report.composition.total_accounts,68);
 assert.equal(report.compiler_status,'ATOMIC_MESSAGE_ACCOUNT_LIMIT');
 assert.ok(report.composition.transaction_bytes<1232);assert.equal(report.composition.account_limit,64);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
});
function oversizedInstructions(b){
 b.otherInstructions=Array.from({length:5},()=>({...b.swapInstruction,programId:other,
  data:Buffer.alloc(256).toString('base64')}));
}
test('oversized profile is replaced automatically and SELL is rebuilt from the new BUY minimum',async()=>{
 const {report,calls,messages}=await run({editBuild:(b,u)=>{
  if(u.searchParams.get('maxAccounts')==='40')oversizedInstructions(b);
  else if(b.inputMint===WSOL)b.otherAmountThreshold='12345678';
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.selected_route_profile,'ACCOUNT_BUDGET_48');
 assert.equal(report.route_search_attempts[0].status,'ATOMIC_MESSAGE_SIZE_LIMIT');
 assert.equal(report.route_search_attempts[1].status,'ATOMIC_MESSAGE_COMPILED');
 const builds=calls.filter(x=>x.method==='build');
 assert.deepEqual(builds.map(x=>x.url.searchParams.get('maxAccounts')),['40','40','48','48']);
 assert.equal(builds[3].url.searchParams.get('amount'),'12345678');
 assert.equal(report.sell_input_raw,'12345678');assert.equal(report.buy_min_tokens_raw,'12345678');
 assert.equal(messages.length,2);assert.ok(report.composition.transaction_bytes<=1232);
 assert.equal(report.costsComplete,false);
});
test('one common venue profile is derived from verified routes and fits within eight build requests',async()=>{
 const {report,calls}=await run({editBuild:(b,u)=>{
  b.routePlan[0].swapInfo={ammKey:other,label:'Pump.fun Amm',inputMint:b.inputMint,outputMint:b.outputMint};
  if(!u.searchParams.has('dexes'))oversizedInstructions(b);
 }});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.selected_route_profile,'COMMON_VENUE_48');
 assert.equal(report.route_search_attempts.length,4);
 const builds=calls.filter(x=>x.method==='build');assert.equal(builds.length,8);
 assert.equal(builds[6].url.searchParams.get('dexes'),'Pump.fun Amm');
 assert.equal(builds[7].url.searchParams.get('dexes'),'Pump.fun Amm');
 assert.equal(report.route_search_attempts[3].venue_restricted,true);
 assert.equal(JSON.stringify(report).includes('Pump.fun Amm'),false);
 assert.equal(report.standalone_sell_verified,false);assert.equal(report.signed,false);assert.equal(report.broadcast,false);
});
test('common venue exhaustion stops without simulation and a provider violating venue scope is rejected',async()=>{
 for(const ignoreVenue of [false,true]){
  const {report,calls}=await run({editBuild:(b,u)=>{
   b.routePlan[0].swapInfo={ammKey:other,label:u.searchParams.has('dexes')&&ignoreVenue?
    'Different Venue':'Pump.fun Amm',inputMint:b.inputMint,outputMint:b.outputMint};
   oversizedInstructions(b);
  }});
  assert.equal(report.status,ignoreVenue?'ATOMIC_BUILD_VENUE_SCOPE_UNVERIFIED':'ATOMIC_COMPACT_ROUTES_EXHAUSTED');
  assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
  assert.equal(calls.some(x=>x.method==='getFeeForMessage'),false);
  assert.ok(calls.filter(x=>x.method==='build').length<=8);
  assert.equal(report.costsComplete,false);assert.equal(report.approvedForTrading,false);
 }
});
test('authentication error after an oversized candidate stops retries and clears stale pair fields',async()=>{
 const {report,calls}=await run({editBuild:oversizedInstructions,respondBuild:u=>
  u.searchParams.get('maxAccounts')==='48'?new Response('{}',{status:401}):null});
 assert.equal(report.failed_stage,'BUY_BUILD');assert.equal(report.provider_http_status,401);
 assert.equal(report.builds_verified,0);assert.equal(report.selected_route_profile,null);
 assert.equal(report.composition,null);assert.equal(report.buy_min_tokens_raw,undefined);
 assert.equal(calls.filter(x=>x.method==='build').length,3);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
});
test('automatic route search stops at the original freshness deadline',async()=>{
 let clock=0;
 const {report,calls}=await run({editBuild:b=>{clock+=12000;oversizedInstructions(b);}}, {now:()=>clock});
 assert.equal(report.status,'ATOMIC_BUILD_PAIR_STALE');
 assert.equal(calls.filter(x=>x.method==='build').length,3);
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
});
test('ALT coverage optimization reduces bytes while preserving all instruction accounts and roles',async()=>{
 const smallTable=new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58();
 const fullTable=new sdk.PublicKey(new Uint8Array(32).fill(9)).toBase58();
 const addresses=Array.from({length:6},(_,i)=>new sdk.PublicKey(new Uint8Array(32).fill(i+20)).toBase58());
 const values=[...lookupFixture(addresses.slice(0,4)).result.value,...lookupFixture(addresses).result.value];
 const {report,messages,calls}=await run({editBuild:b=>{
  b.addressesByLookupTableAddress={[smallTable]:addresses.slice(0,4),[fullTable]:addresses};
  b.swapInstruction.accounts.push(...addresses.map(pubkey=>({pubkey,isSigner:false,isWritable:true})));
 },lookups:wrap(values)});
 assert.equal(report.status,'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR');
 assert.equal(report.composition.lookup_tables_requested,2);assert.equal(report.composition.lookup_tables_used,1);
 assert.equal(calls.filter(x=>x.method==='getMultipleAccounts'&&x.params[0].includes(smallTable)).length,1);
 const tables=[smallTable,fullTable].map((key,i)=>new sdk.AddressLookupTableAccount({key:new sdk.PublicKey(key),
  state:sdk.AddressLookupTableAccount.deserialize(Buffer.from(values[i].data[0],'base64'))}));
 for(const tx of messages){
  assert.equal(tx.message.addressTableLookups[0].accountKey.toBase58(),fullTable);
  const decoded=sdk.TransactionMessage.decompile(tx.message,{addressLookupTableAccounts:tables});
  assert.deepEqual(decoded.instructions[2].keys.map(x=>({key:x.pubkey.toBase58(),signer:x.isSigner,writable:x.isWritable})),
   [owner,...addresses].map((key,i)=>({key,signer:i===0,writable:true})));
  const baseline=new sdk.VersionedTransaction(decoded.compileToV0Message(tables));
  assert.ok(tx.serialize().length<baseline.serialize().length);
 }
});
test('compiler diagnostics never emit exception text, key material or unapproved fields',async()=>{
 const unknown=new Error(owner+' fixture-key');unknown.atomicCode='unknown '+mint;
 unknown.atomicComposition={transaction_bytes:Infinity,total_accounts:NaN,address:owner};
 assert.deepEqual(classifyAtomicCompileFailure(unknown),
  {status:'ATOMIC_MESSAGE_OR_LOOKUPS_UNVERIFIED',composition:{}});
 const compiler=createAtomicCompiler(sdk);let attempts=0;
 const {report,calls}=await run({}, {compile:async params=>{
  if(++attempts===2)throw atomicCompileError('ATOMIC_MESSAGE_SIZE_LIMIT',
   {transaction_bytes:1500,address:owner,key:'fixture-key'});
  return compiler(params);
 }});
 assert.equal(report.failed_stage,'FINAL_MESSAGE_COMPILE');assert.equal(report.status,'ATOMIC_MESSAGE_SIZE_LIMIT');
 assert.equal(report.composition.transaction_bytes,1500);
 assert.equal(calls.filter(x=>x.method==='simulateTransaction').length,1);
 assert.equal(calls.some(x=>x.method==='getFeeForMessage'),false);
 for(const secret of [owner,mint,'fixture-key'])assert.equal(JSON.stringify(report).includes(secret),false);
 assert.equal(report.costsComplete,false);assert.equal(report.standalone_sell_verified,false);
});
test('compiler rejects conflicting lookup maps, repeated non-idempotent ATAs and oversized messages',async()=>{
 const make=createAtomicCompiler(sdk),buy=build(WSOL,mint,'10000000'),sell=build(mint,WSOL,'19800000');
 const params={owner,buy,sell,computeUnitLimit:1400000,computeUnitPrice:'2000',rpc:async()=>null};
 buy.addressesByLookupTableAddress={[other]:[owner]};sell.addressesByLookupTableAddress={[other]:[mint]};
 await assert.rejects(()=>make(params));
 buy.addressesByLookupTableAddress={};sell.addressesByLookupTableAddress={};
 const ata={programId:'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  accounts:[{pubkey:owner,isSigner:true,isWritable:true},{pubkey:other,isSigner:false,isWritable:true}],data:'AA=='};
 buy.setupInstructions=[ata];sell.setupInstructions=[ata];await assert.rejects(()=>make(params));
 buy.setupInstructions=[];sell.setupInstructions=[];
 buy.otherInstructions=Array.from({length:5},()=>({...buy.swapInstruction,programId:other,data:Buffer.alloc(256).toString('base64')}));
 await assert.rejects(()=>make(params));
});
test('compiler output with signatures or a foreign fee payer cannot reach simulation',async()=>{
 const compile=async()=>({version:0,allSignaturesZero:false,feePayer:owner,requiredSignatures:1,swapCount:2,
  transactionBytes:200,messageBytes:100,instructions:[],transactionBase64:'fixture',messageBase64:'fixture'});
 const {report,calls}=await run({}, {compile});
 assert.equal(report.status,'ATOMIC_MESSAGE_AUTHORITY_OR_SIZE_UNVERIFIED');
 assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
});
test('new research action preserves user scope, BUY provenance and no live operations',()=>{
 const code=fs.readFileSync(new URL('../supabase/functions/pulse-independent-quote/index.ts',import.meta.url),'utf8');
 const branch=code.slice(code.indexOf('if(atomicV2Research){'),code.indexOf('if(venueProbe){'));
 assert.ok(code.includes('txV2Research||atomicV2Research'));
 assert.ok(branch.includes('user_id:"eq."+user.id'));assert.ok(branch.includes('pulse_research_wallets'));
 assert.ok(branch.includes('event?.signature'));assert.ok(branch.includes('["A","B"].includes'));
 assert.ok(code.includes('query.set("side","eq.BUY")'));
 assert.equal(/\.sign\s*\(|sendRawTransaction|sendTransaction|\/execute|\/submit/.test(branch),false);
});
function uiContext(invoke){
 const source=fs.readFileSync(new URL('./dashboard.js',import.meta.url),'utf8');
 const start=source.indexOf('function resetAtomicRoundtrip('),end=source.indexOf('// Independently observes past Solana',start);
 const elements={observedWalletBuySelect:{value:'0'},atomicRoundtripResult:{textContent:''},atomicRoundtripBtn:{}};
 const context={state:{session:{user:{id:'user1'}},atomicRequest:0,atomicBusy:false,atomicLoadedUser:null,
  atomicBuysUser:'user1',atomicWalletsUser:'user1',atomicRoundtrip:null,
  researchWallets:[{network:'solana',is_default:true}],observedWalletBuys:[{wallet:owner,mint,category:'B'}]},
  document:{body:{dataset:{pulseView:'shadow'}}},el:id=>elements[id],
  sb:{functions:{invoke}},elements};
 vm.createContext(context);vm.runInContext(source.slice(start,end),context);return context;
}
test('UI runs the new experiment once automatically, using the selected BUY without repeating old preview',async()=>{
 const calls=[],context=uiContext(async(name,request)=>{
  calls.push({name,request});return {data:{ok:true,status:'ATOMIC_FIXTURE',message_built:false}};
 });
 await context.loadAtomicRoundtripResearch({automatic:true});
 await context.loadAtomicRoundtripResearch({automatic:true});
 assert.equal(calls.length,1);
 assert.equal(calls[0].request.body.action,'preview_jupiter_v2_atomic_roundtrip');
 assert.equal(calls[0].request.body.wallet,owner);assert.equal(calls[0].request.body.mint,mint);
 assert.equal(calls[0].request.body.stake_sol,0.01);assert.equal(calls[0].request.body.research_only,true);
 assert.ok(context.elements.atomicRoundtripResult.textContent.includes('CONJUNTA'));
 assert.ok(context.elements.atomicRoundtripResult.textContent.toLowerCase().includes('não comprova uma venda separada'));
});
test('UI shows local compile failure and limits without misreporting successful provider builds as unknown',()=>{
 const context=uiContext(async()=>({data:{ok:true}}));
 context.state.atomicRoundtrip={status:'ATOMIC_MESSAGE_SIZE_LIMIT',builds_verified:2,
  failed_stage:'MESSAGE_COMPILE',compiler_status:'ATOMIC_MESSAGE_SIZE_LIMIT',message_built:false,
  composition:{total_accounts:45,account_limit:64,transaction_bytes:1432,transaction_byte_limit:1232}};
 context.renderAtomicRoundtrip();
 const shown=context.elements.atomicRoundtripResult.textContent;
 assert.ok(shown.includes('Etapa bloqueada: MESSAGE_COMPILE'));
 assert.ok(shown.includes('compra e venda verificadas (HTTP 200)'));
 assert.ok(shown.includes('Contas únicas: 45 / 64'));
 assert.ok(shown.includes('1432 / 1232 bytes'));
 assert.equal(shown.includes('NENHUMA OU NÃO VERIFICADA'),false);
 assert.equal(shown.includes('HTTP do provider: NÃO REGISTRADO'),false);
});
test('UI distinguishes atomic fee, isolated fee and its explicit token-inventory block',()=>{
 const context=uiContext(async()=>({data:{ok:true}}));
 context.state.atomicRoundtrip={status:'ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR',
  rpc_fee_lamports:'5960',isolated_sell:{status:'ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED',
   inventory_condition:'BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY',rpc_fee_lamports:'5480',
   simulation:'ATOMIC_SIMULATION_RPC_ERROR'},cost_audit:{diagnostics:{
    ata_rpc_status:'SNAPSHOT_VERIFIED',unresolved_calls:0,invalid_prestate_accounts:0,
    unverified_payer_accounts:0,mint_rpc_status:'SNAPSHOT_VERIFIED',rent_sizes_verified:[165,170]}}};
 context.renderAtomicRoundtrip();
 const shown=context.elements.atomicRoundtripResult.textContent;
 assert.ok(shown.includes('Preço Executável · pesquisa SHADOW: 4/5'));
 assert.ok(shown.includes('CONJUNTA: 5960 lamports'));
 assert.ok(shown.includes('isolada: 5480 lamports'));
 assert.ok(shown.includes('Venda isolada bloqueada: o token dessa rota não está na carteira'));
 assert.ok(shown.includes('pagadores não confirmados=0'));
 assert.ok(shown.includes('tamanhos de rent confirmados=165, 170'));
 assert.ok(shown.includes('Ponto 5/5 de pesquisa permanece aberto'));
});
test('UI waits for matching user sources and never auto-runs outside Results or with category C',async()=>{
 const calls=[],c=uiContext(async()=>{calls.push(1);return {data:{ok:true}};});
 c.document.body.dataset.pulseView='home';await c.loadAtomicRoundtripResearch({automatic:true});
 c.document.body.dataset.pulseView='shadow';c.state.atomicBuysUser='other-user';
 await c.loadAtomicRoundtripResearch({automatic:true});
 c.state.atomicBuysUser='user1';c.state.observedWalletBuys[0].category='C';
 await c.loadAtomicRoundtripResearch();assert.equal(calls.length,0);
});
test('UI discards a response after the selected token changes or logout',async()=>{
 let resolve;const c=uiContext(()=>new Promise(r=>{resolve=r;}));
 const first=c.loadAtomicRoundtripResearch();
 c.elements.observedWalletBuySelect.value='1';c.state.observedWalletBuys.push({wallet:owner,mint:other,category:'B'});
 c.resetAtomicRoundtrip();resolve({data:{ok:true,status:'OLD_TOKEN'}});await first;
 assert.equal(c.state.atomicRoundtrip,null);assert.equal(c.state.atomicBusy,false);
 const second=c.loadAtomicRoundtripResearch();
 c.state.session=null;resolve({data:{ok:true,status:'OLD_USER'}});await second;
 assert.equal(c.state.atomicRoundtrip,null);
});
