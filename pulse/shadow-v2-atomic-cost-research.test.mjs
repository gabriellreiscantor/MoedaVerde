import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@solana/web3.js';
import {planAtomicCosts,researchAtomicCosts,inspectAtomicCostMint}
 from '../supabase/functions/pulse-independent-quote/v2-atomic-cost-research.mjs';
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-mint-research.mjs';
import {ATA_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs';
import {WSOL} from '../supabase/functions/pulse-independent-quote/quote-guard.mjs';
import {createToken2022SizeProbe} from '../supabase/functions/pulse-independent-quote/v2-atomic-roundtrip-compiler.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v';
const mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const keyBytes=x=>new sdk.PublicKey(x).toBytes();
const deriveAta=(holder,program,m)=>sdk.PublicKey.findProgramAddressSync(
 [keyBytes(holder),keyBytes(program),keyBytes(m)],new sdk.PublicKey(ATA_PROGRAM))[0].toBase58();
const wrap=(value,slot=123)=>({result:{context:{slot},value}});
function envelope(bytes,program){return {owner:program,executable:false,lamports:333333,
 data:[Buffer.from(bytes).toString('base64'),'base64']};}
function mintAccount(program,{extensions=[]}={}){
 const bytes=Buffer.alloc(extensions.length?166+extensions.reduce((n,x)=>n+4+x.bytes.length,0):82);
 bytes[44]=6;bytes[45]=1;
 if(extensions.length){bytes[165]=1;let offset=166;
  for(const e of extensions){bytes.writeUInt16LE(e.type,offset);bytes.writeUInt16LE(e.bytes.length,offset+2);
   Buffer.from(e.bytes).copy(bytes,offset+4);offset+=4+e.bytes.length;}}
 return envelope(bytes,program);
}
function feeConfig(){
 const bytes=Buffer.alloc(108);
 bytes.writeBigUInt64LE(1n,72);bytes.writeBigUInt64LE(5000n,80);bytes.writeUInt16LE(100,88);
 bytes.writeBigUInt64LE(100n,90);bytes.writeBigUInt64LE(9999999999999999999n,98);bytes.writeUInt16LE(250,106);
 return bytes;
}
function ata(m,program){
 const keys=[owner,deriveAta(owner,program,m),owner,m,'11111111111111111111111111111111',program];
 return {programId:ATA_PROGRAM,data:Uint8Array.of(1),accounts:keys.map((pubkey,i)=>({pubkey,isSigner:i===0,isWritable:i<2}))};
}
function close(ix,recipient=owner){return {programId:ix.accounts[5].pubkey,data:Uint8Array.of(9),
 accounts:[ix.accounts[1].pubkey,recipient,owner].map((pubkey,i)=>({pubkey,isSigner:i===2,isWritable:i<2}))};}
function setup({instructions=null,researchOwnerIsVerifiedSigner=true}={}){
 const w=ata(WSOL,SPL_TOKEN_PROGRAM),t=ata(mint,TOKEN_2022_PROGRAM);
 const builds=[{inputMint:WSOL,outputMint:mint,routePlan:[{swapInfo:{inputMint:WSOL,outputMint:mint}}]},
  {inputMint:mint,outputMint:WSOL,routePlan:[{swapInfo:{inputMint:mint,outputMint:WSOL}}]}];
 const plan=planAtomicCosts({owner,builds,deriveAta,researchOwnerIsVerifiedSigner,
  instructions:instructions??[w,t,close(w),w,t,close(w)]});
 return {plan,builds,w,t};
}
function tokenAccount(d,size=d.tokenProgram===TOKEN_2022_PROGRAM?170:165){
 const bytes=Buffer.alloc(size);
 Buffer.from(keyBytes(d.mint)).copy(bytes,0);Buffer.from(keyBytes(d.holder)).copy(bytes,32);bytes[108]=1;
 if(bytes.length>165){bytes[165]=2;bytes.writeUInt16LE(7,166);}
 return envelope(bytes,d.tokenProgram);
}
function environment(plan,options={}){
 const calls=[];
 const rpc=async(method,params)=>{
  calls.push({method,params});
  if(options.unavailable)return null;
  if(method==='simulateTransaction')return options.sizeProbeResponse??{error:{code:-1}};
  if(method==='getEpochInfo')return options.epochError?{error:{code:429}}:
   {result:{epoch:options.epoch??100,absoluteSlot:options.slot??123}};
  if(method==='getMinimumBalanceForRentExemption')return options.rentError??
   {result:options.rentBySize?.[params[0]]??(params[0]===165?111111:222222)};
  if(method==='getMultipleAccounts'){
   assert.equal(params[1].minContextSlot,123);
   const isAta=params[0].every(x=>plan.destinations.some(d=>d.address===x));
   if(isAta)return options.ataError??wrap(options.accounts??params[0].map(()=>null),options.slot??123);
   if(options.mintError)return options.mintError;
   return wrap(params[0].map(m=>options.mintOverrides?.[m]??mintAccount(m===WSOL?SPL_TOKEN_PROGRAM:TOKEN_2022_PROGRAM)),options.slot??123);
  }
  throw Error('Unexpected cost RPC');
 };
 return {calls,rpc};
}
async function run(options={},givenPlan=setup().plan){
 const env=environment(givenPlan,options);
 const post=givenPlan.destinations.map(d=>d.mint===WSOL?null:tokenAccount(d));
 const report=await researchAtomicCosts({plan:givenPlan,rpc:env.rpc,keyBytes,simulationSlot:123,
  simulationRpc:wrap({err:null,accounts:options.post??post}),compileSizeProbe:options.compileSizeProbe});
 return {report,...env};
}
test('actual ATA PDA verification includes wrapped SOL and de-duplicates idempotent creates',()=>{
 const {plan}=setup();
 assert.equal(plan.verified,true);assert.equal(plan.top_level_ata_calls,4);
 assert.equal(plan.destinations.length,2);assert.equal(plan.unresolved_calls,0);
 assert.equal(plan.duplicate_idempotent_calls,2);assert.equal(plan.route_mint_coverage_complete,true);
 assert.ok(plan.mints.includes(WSOL));
});
test('rent separates unique missing reserves, repeated funding, peak and conditional returns',async()=>{
 const {report,calls}=await run();
 assert.equal(report.status,'ATOMIC_COST_SCOPE_ESTIMATED');
 assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,'333333');
 assert.equal(report.ata_payer.research_taker_reserve_lamports,'333333');
 assert.equal(report.lifecycle.creation_funding_events,3);
 assert.equal(report.lifecycle.gross_rent_funding_lamports,'444444');
 assert.equal(report.lifecycle.peak_rent_only_lamports,'333333');
 assert.equal(report.lifecycle.rent_not_returned_to_owner_in_message_lamports,'222222');
 assert.equal(report.lifecycle.return_to_owner_events,2);
 assert.equal(report.post_simulation.present_token_accounts,1);
 assert.equal(report.post_simulation.closed_or_absent_accounts,1);
 assert.equal(report.transfer_fees.status,'NO_TRANSFER_FEE_CONFIG_FOR_VERIFIED_ROUTE_MINTS');
 assert.deepEqual(calls.filter(x=>x.method==='getMinimumBalanceForRentExemption').map(x=>x.params[0]).sort(),[165,170]);
 assert.equal(report.costsComplete,false);assert.equal(report.actual_paid,false);assert.equal(report.standalone_sell_verified,false);
 for(const key of [owner,mint,WSOL,...setup().plan.destinations.map(x=>x.address)])assert.equal(JSON.stringify(report).includes(key),false);
});
test('existing ATAs create no fresh reserve and a closed preexisting account is not new-message rent',async()=>{
 const {w,t}=setup();const {plan}=setup({instructions:[w,t,close(w)]});
 const {report}=await run({accounts:plan.destinations.map(d=>tokenAccount(d))},plan);
 assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,'0');
 assert.equal(report.lifecycle.gross_rent_funding_lamports,'0');
 assert.equal(report.lifecycle.return_to_owner_events,0);
 assert.equal(report.lifecycle.return_events_scope,'ONLY_RENT_FUNDED_BY_THIS_MESSAGE');
});
test('epoch switch selects the exact raw Token-2022 fee schedule and preserves u64 cap precision',()=>{
 const account=mintAccount(TOKEN_2022_PROGRAM,{extensions:[{type:1,bytes:feeConfig()}]});
 const older=inspectAtomicCostMint(account,{epoch:99}),newer=inspectAtomicCostMint(account,{epoch:100});
 assert.equal(older.active_transfer_fee.basis_points,100);assert.equal(older.active_transfer_fee.maximum_fee_raw,'5000');
 assert.equal(newer.active_transfer_fee.basis_points,250);
 assert.equal(newer.active_transfer_fee.maximum_fee_raw,'9999999999999999999');
 assert.equal(newer.ata_size_bytes,182); // ImmutableOwner + TransferFeeAmount TLV
 assert.equal(inspectAtomicCostMint(account).transfer_fee_verified,false);
});
test('fee configuration does not assert aggregate route charges or deduct the fee twice',async()=>{
 const {report}=await run({mintOverrides:{[mint]:mintAccount(TOKEN_2022_PROGRAM,{extensions:[{type:1,bytes:feeConfig()}]})}});
 assert.equal(report.transfer_fees.status,'EPOCH_CONFIGS_VERIFIED_ROUTE_DEBITS_UNRECONCILED');
 assert.equal(report.transfer_fees.active_schedules[0].basis_points,250);
 assert.equal(report.transfer_fees.amounts_subtracted_from_quote,false);
 assert.equal(report.transfer_fees.actual_route_transfer_fee_paid,false);
 assert.equal(report.costsComplete,false);
});
test('missing epoch leaves a present fee configuration unverified, never zero',async()=>{
 const {report}=await run({epochError:true,mintOverrides:{[mint]:mintAccount(TOKEN_2022_PROGRAM,
  {extensions:[{type:1,bytes:feeConfig()}]})}});
 assert.equal(report.transfer_fees.epoch_verified,false);
 assert.equal(report.transfer_fees.status,'ROUTE_MINT_FEE_COVERAGE_INCOMPLETE');
 assert.equal(report.transfer_fees.active_schedules.length,0);
});
test('RPC failure or incomparable snapshots never become zero missing-account reserves',async()=>{
 for(const options of [{unavailable:true},{slot:160}]){
  const {report}=await run(options);
  assert.equal(report.status,'ATOMIC_COST_SCOPE_PARTIAL');
  assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,undefined);
  assert.equal(report.lifecycle,null);assert.equal(report.costsComplete,false);
 }
});
test('wrong ATA identity and payer fail closed instead of assigning rent to the user',async()=>{
 const {plan,w}=setup();
 const wrong=tokenAccount(plan.destinations[0]);const data=Buffer.from(wrong.data[0],'base64');data[0]^=1;
 wrong.data[0]=data.toString('base64');
 const {report}=await run({accounts:[wrong,null]},plan);
 assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,null);
 assert.equal(report.lifecycle,null);
 w.accounts[0].isSigner=false;
 const badPlan=setup({instructions:[w],researchOwnerIsVerifiedSigner:false}).plan;
 const other=await run({},badPlan);
 assert.equal(other.report.ata_payer.conditional_payer_attribution_complete,false);
 assert.equal(other.report.lifecycle,null);
});
test('unresolved PDA or unsupported ATA operation remains partial',async()=>{
 const {w}=setup();w.accounts[1].pubkey=owner;
 const {plan}=setup({instructions:[w]});assert.equal(plan.unresolved_calls,1);
 const {report}=await run({},plan);
 assert.equal(report.lifecycle,null);assert.equal(report.status,'ATOMIC_COST_SCOPE_PARTIAL');
});
test('incomplete route mint coverage cannot certify the full route fee configuration',async()=>{
 const {plan}=setup();plan.route_mint_coverage_complete=false;
 const {report}=await run({},plan);
 assert.equal(report.transfer_fees.fee_configs_verified,2);
 assert.equal(report.transfer_fees.status,'ROUTE_MINT_FEE_COVERAGE_INCOMPLETE');
});
test('malformed TLV, duplicate extensions, wrong owner and uninitialized mint never prove a fee config',()=>{
 const fee=feeConfig(),bad=Buffer.from(fee);bad.writeUInt16LE(10001,106);
 const uninitialized=mintAccount(TOKEN_2022_PROGRAM);const b=Buffer.from(uninitialized.data[0],'base64');b[45]=0;
 uninitialized.data[0]=b.toString('base64');
 for(const a of [uninitialized,{...mintAccount(TOKEN_2022_PROGRAM),owner},
  mintAccount(TOKEN_2022_PROGRAM,{extensions:[{type:1,bytes:fee},{type:1,bytes:fee}]}),
  mintAccount(TOKEN_2022_PROGRAM,{extensions:[{type:1,bytes:Buffer.alloc(107)}]}),
  mintAccount(TOKEN_2022_PROGRAM,{extensions:[{type:1,bytes:bad}]})])
  assert.equal(inspectAtomicCostMint(a,{epoch:100}).transfer_fee_verified,false);
});
test('post-simulation account identity is validated and absent evidence is not a refund receipt',async()=>{
 const {plan}=setup();
 const wrong=tokenAccount(plan.destinations[1]);wrong.owner=SPL_TOKEN_PROGRAM;
 const {report}=await run({post:[null,wrong]},plan);
 assert.equal(report.post_simulation.status,'SIMULATION_ACCOUNTS_PARTIAL');
 assert.equal(report.post_simulation.rent_refund_paid,false);
 const missing=await run({post:[]},plan);assert.equal(missing.report.post_simulation,null);
});
test('message signer privilege verifies ATA payer even when duplicate instruction flags differ',async()=>{
 const {w,t}=setup();const repeated=structuredClone(w);repeated.accounts[0].isSigner=false;
 t.accounts[0].isSigner=false;
 const {plan}=setup({instructions:[w,t,close(w),repeated,close(w)]});
 assert.equal(plan.unresolved_calls,0);assert.equal(plan.duplicate_idempotent_calls,1);
 assert.ok(plan.destinations.every(d=>d.payerRole==='RESEARCH_TAKER'));
 const {report}=await run({},plan);
 assert.equal(report.ata_payer.research_taker_reserve_lamports,'333333');
 assert.equal(report.diagnostics.unverified_payer_accounts,0);
 assert.equal(report.lifecycle.gross_rent_funding_lamports,'444444');
});
test('an instruction signer flag cannot replace the verified compiled-message authority',async()=>{
 const {plan}=setup({researchOwnerIsVerifiedSigner:false});
 const {report}=await run({},plan);
 assert.equal(report.ata_payer.conditional_payer_attribution_complete,false);
 assert.equal(report.diagnostics.unverified_payer_accounts,2);
 assert.equal(report.lifecycle,null);assert.equal(report.status,'ATOMIC_COST_SCOPE_PARTIAL');
});
test('zero-lamport empty system accounts are absent in chain and simulated account snapshots',async()=>{
 const absent={owner:'11111111111111111111111111111111',executable:false,lamports:0,data:['','base64']};
 const {plan}=setup();const post=[absent,tokenAccount(plan.destinations[1])];
 const {report}=await run({accounts:[absent,absent],post},plan);
 assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,'333333');
 assert.equal(report.post_simulation.status,'SIMULATION_ACCOUNTS_OBSERVED');
 assert.equal(report.post_simulation.closed_or_absent_accounts,1);
 assert.equal(report.diagnostics.invalid_prestate_accounts,0);
 const funded={...absent,lamports:1};
 const invalid=await run({accounts:[funded,null],post:[funded,post[1]]},plan);
 assert.equal(invalid.report.ata_accounts.total_conditional_ata_reserve_lamports,null);
 assert.equal(invalid.report.diagnostics.invalid_prestate_accounts,1);
 assert.equal(invalid.report.post_simulation.status,'SIMULATION_ACCOUNTS_PARTIAL');
 assert.equal(invalid.report.lifecycle,null);
});
test('reserve diagnostics distinguish account RPC, mint sizing and rent failures without leaking payloads',async()=>{
 const secret=owner+' fixture-key';
 const rpcFailure=await run({ataError:{error:{code:429,message:secret}}});
 assert.equal(rpcFailure.report.diagnostics.ata_rpc_status,'RPC_ERROR');
 assert.equal(rpcFailure.report.diagnostics.ata_rpc_error_code,429);
 assert.equal(rpcFailure.report.lifecycle,null);
 const mintFailure=await run({mintError:{error:{code:-32005,message:secret}}});
 assert.equal(mintFailure.report.diagnostics.mint_rpc_status,'RPC_ERROR');
 assert.equal(mintFailure.report.diagnostics.mint_rpc_error_code,-32005);
 assert.ok(mintFailure.report.diagnostics.mint_sizes.every(x=>x.status==='MINT_LAYOUT_UNVERIFIED'));
 const unsupported=await run({mintOverrides:{[mint]:mintAccount(TOKEN_2022_PROGRAM,
  {extensions:[{type:65534,bytes:Buffer.alloc(1)}]})}});
 assert.equal(unsupported.report.diagnostics.mint_sizes[1].status,'TOKEN2022_ACCOUNT_SIZE_UNKNOWN');
 assert.equal(unsupported.report.diagnostics.mint_sizes[1].size_bytes,null);
 assert.equal(unsupported.report.lifecycle,null);
 const rentFailure=await run({rentError:{error:{code:-32602,message:secret}}});
 assert.deepEqual(rentFailure.report.diagnostics.rent_sizes_requested,[165,170]);
 assert.deepEqual(rentFailure.report.diagnostics.rent_sizes_verified,[]);
 assert.deepEqual(rentFailure.report.diagnostics.rent_rpc_error_codes,[-32602,-32602]);
 assert.equal(rentFailure.report.lifecycle,null);
 for(const x of [rpcFailure,mintFailure,unsupported,rentFailure]){
  assert.equal(x.report.costsComplete,false);
  for(const value of [owner,mint,'fixture-key'])assert.equal(JSON.stringify(x.report).includes(value),false);
 }
});
test('unresolved ATA diagnostics use fixed reasons and do not hide an invalid PDA as zero reserve',async()=>{
 const {w,t}=setup();w.accounts[1].pubkey=owner;t.data=Uint8Array.of(2);
 const {plan}=setup({instructions:[w,t]});
 const {report}=await run({},plan);
 assert.deepEqual(report.diagnostics.unresolved_reason_counts,
  {ATA_PDA_MISMATCH:1,ATA_INSTRUCTION_LAYOUT_UNVERIFIED:1});
 assert.equal(report.diagnostics.unresolved_calls,2);
 assert.equal(report.lifecycle,null);assert.equal(report.status,'ATOMIC_COST_SCOPE_PARTIAL');
});
function sizeResponse(size=174,options={}){
 const bytes=Buffer.alloc(8);bytes.writeBigUInt64LE(BigInt(size));
 return wrap({err:options.err??null,returnData:{programId:options.program??TOKEN_2022_PROGRAM,
  data:options.data??[bytes.toString('base64'),'base64']}},options.slot??123);
}
const sizeOptions=(extra={})=>({mintOverrides:{[mint]:mintAccount(TOKEN_2022_PROGRAM,
 {extensions:[{type:26,bytes:Buffer.alloc(33)}]})},
 compileSizeProbe:m=>createToken2022SizeProbe(sdk,{owner,mint:m}),sizeProbeResponse:sizeResponse(),...extra});
test('program getter resolves an unsupported local extension and rent for its exact account size',async()=>{
 const {report,calls}=await run(sizeOptions());
 assert.equal(report.status,'ATOMIC_COST_SCOPE_ESTIMATED');
 assert.equal(report.diagnostics.mint_sizes[1].status,'TOKEN2022_ACCOUNT_SIZE_PROGRAM_VERIFIED');
 assert.equal(report.diagnostics.mint_sizes[1].size_bytes,174);
 assert.equal(report.diagnostics.mint_sizes[1].local_size_reason,'TOKEN2022_UNSUPPORTED_MINT_EXTENSION_26');
 assert.equal(report.diagnostics.ata_sizes_unverified,0);
 assert.deepEqual(report.diagnostics.rent_sizes_verified,[165,174]);
 assert.equal(calls.filter(x=>x.method==='simulateTransaction').length,1);
 assert.equal(report.costsComplete,false);assert.equal(report.approvedForTrading,false);
 for(const key of [owner,mint])assert.equal(JSON.stringify(report).includes(key),false);
});
test('four route mints and seven ATA calls do not hide the unsupported fourth mint behind known 165/170 rents',async()=>{
 const third=new sdk.PublicKey(new Uint8Array(32).fill(4)).toBase58(),
  fourth=new sdk.PublicKey(new Uint8Array(32).fill(5)).toBase58();
 const {w,t}=setup(),a3=ata(third,SPL_TOKEN_PROGRAM),a4=ata(fourth,TOKEN_2022_PROGRAM);
 const builds=[{inputMint:WSOL,outputMint:mint,routePlan:[
  {swapInfo:{inputMint:WSOL,outputMint:third}},{swapInfo:{inputMint:third,outputMint:mint}}]},
  {inputMint:mint,outputMint:WSOL,routePlan:[
   {swapInfo:{inputMint:mint,outputMint:fourth}},{swapInfo:{inputMint:fourth,outputMint:WSOL}}]}];
 const plan=planAtomicCosts({owner,builds,deriveAta,researchOwnerIsVerifiedSigner:true,
  instructions:[w,t,a3,a4,close(w),w,a3,a4,close(w)]});
 const mintOverrides={[third]:mintAccount(SPL_TOKEN_PROGRAM),[fourth]:mintAccount(TOKEN_2022_PROGRAM,
  {extensions:[{type:26,bytes:Buffer.alloc(33)}]})};
 const before=await run({mintOverrides},plan);
 assert.equal(before.report.ata_accounts.total_conditional_ata_reserve_lamports,null);
 assert.deepEqual(before.report.diagnostics.rent_sizes_verified,[165,170]);
 assert.equal(before.report.diagnostics.ata_sizes_unverified,1);
 const after=await run({...sizeOptions(),mintOverrides,rentBySize:{165:111111,170:222222,174:333333}},plan);
 assert.equal(after.report.diagnostics.ata_calls,7);assert.equal(after.report.diagnostics.unique_atas,4);
 assert.equal(after.report.ata_accounts.total_conditional_ata_reserve_lamports,'777777');
 assert.equal(after.report.lifecycle.gross_rent_funding_lamports,'888888');
 assert.equal(after.report.lifecycle.peak_rent_only_lamports,'777777');
 assert.equal(after.report.lifecycle.rent_not_returned_to_owner_in_message_lamports,'666666');
 assert.equal(after.report.status,'ATOMIC_COST_SCOPE_ESTIMATED');
});
test('wrong program, failed getter, malformed size or incomparable slot never supply a reserve',async()=>{
 const responses=[sizeResponse(174,{program:SPL_TOKEN_PROGRAM}),sizeResponse(174,{err:{Custom:1}}),
  sizeResponse(174,{slot:160}),sizeResponse(174,{slot:122}),sizeResponse(165),sizeResponse(2001),
  sizeResponse(174,{data:['AQ==','base64']}),sizeResponse(174,{data:['x'.repeat(13),'base64']}),
  {error:{http_status:429,code:-1,message:owner}}];
 for(const sizeProbeResponse of responses){
  const {report}=await run(sizeOptions({sizeProbeResponse}));
  assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,null);
  assert.equal(report.lifecycle,null);assert.equal(report.status,'ATOMIC_COST_SCOPE_PARTIAL');
  assert.equal(report.diagnostics.ata_sizes_unverified,1);
  assert.equal(JSON.stringify(report).includes(owner),false);
 }
});
test('missing or unsafe size getter adapter remains partial without issuing a probe',async()=>{
 for(const compileSizeProbe of [undefined,()=>{throw Error(owner);},()=>({version:0,
  allSignaturesZero:false,feePayer:owner,transactionBase64:'fixture'})]){
  const {report,calls}=await run(sizeOptions({compileSizeProbe}));
  assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,null);
  assert.equal(calls.some(x=>x.method==='simulateTransaction'),false);
 }
});
test('size getter calls are capped at four and an unqueried account size stays unknown',async()=>{
 const tokens=[mint,...[10,11,12,13].map(n=>new sdk.PublicKey(new Uint8Array(32).fill(n)).toBase58())];
 const plan=setup({instructions:tokens.map(m=>ata(m,TOKEN_2022_PROGRAM))}).plan;
 const mintOverrides=Object.fromEntries(tokens.map(m=>[m,mintAccount(TOKEN_2022_PROGRAM,
  {extensions:[{type:26,bytes:Buffer.alloc(33)}]})]));
 const {report,calls}=await run({...sizeOptions(),mintOverrides},plan);
 assert.equal(calls.filter(x=>x.method==='simulateTransaction').length,4);
 assert.equal(report.diagnostics.ata_sizes_unverified,1);
 assert.equal(report.diagnostics.mint_sizes.filter(x=>x.size_probe_status==='TOKEN2022_SIZE_PROBE_LIMIT').length,1);
 assert.equal(report.ata_accounts.total_conditional_ata_reserve_lamports,null);
 assert.equal(report.lifecycle,null);assert.equal(report.costsComplete,false);
});
