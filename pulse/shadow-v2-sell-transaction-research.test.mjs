import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {researchSellTransaction,classifyPreparedSell,summarizeSellMessage} from '../supabase/functions/pulse-independent-quote/v2-sell-transaction-research.mjs';
import {LEGACY_TOKEN_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs';
import {COMPUTE_BUDGET_ID} from '../supabase/functions/pulse-independent-quote/v2-message-cost-audit.mjs';
import {WSOL} from '../supabase/functions/pulse-independent-quote/quote-guard.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v';
const mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const context={slot:123};
const empty={result:{context,value:[]}};
const held={result:{context,value:[{pubkey:'ata',account:{executable:false,owner:LEGACY_TOKEN_PROGRAM,
 data:{parsed:{type:'account',info:{owner,mint,state:'initialized',tokenAmount:{amount:'100',decimals:6}}}}}}]}};
const order={inputMint:mint,outputMint:WSOL,taker:owner,inAmount:'100',outAmount:'90',
 otherAmountThreshold:'89',router:'metis',swapMode:'ExactIn',slippageBps:100,
 transactionVersion:0,transaction:'A'.repeat(100)};
const instructions=[{programId:COMPUTE_BUDGET_ID,data:new Uint8Array([2,160,134,1,0])},
 {programId:COMPUTE_BUDGET_ID,data:new Uint8Array([3,232,3,0,0,0,0,0,0])}];
const decoded={version:0,allSignaturesZero:true,researchOwnerIsSigner:true,
 feePayerIsResearchOwner:true,requiredSignatures:1,messageBytes:300,
 serializedMessage:'fixture-message',instructions};
const response=body=>({ok:true,json:async()=>body});
function harness({inventory=held,upstream=order,decode=decoded,simError=null,fee=5100,native=1000000}={}){
 const calls=[];
 const fetcher=async(url,opts)=>{
  if(opts.method==='GET'){calls.push('order');const u=new URL(url);
   assert.equal(u.searchParams.get('inputMint'),mint);assert.equal(u.searchParams.get('outputMint'),WSOL);
   assert.equal(u.searchParams.get('amount'),'100');assert.equal(u.searchParams.get('taker'),owner);
   return response(upstream);}
  const b=JSON.parse(opts.body);calls.push(b.method);
  if(b.method==='getTokenAccountsByOwner')return response(inventory);
  if(b.method==='getFeeForMessage')return response({result:{context,value:fee}});
  if(b.method==='getBalance')return response({result:{context,value:native}});
  if(b.method==='simulateTransaction'){
   assert.equal(b.params[1].sigVerify,false);assert.equal(b.params[1].replaceRecentBlockhash,true);
   return response({result:{context,value:{err:simError,unitsConsumed:50000}}});
  }
  throw Error('Unexpected method');
 };
 return {calls,run:()=>researchSellTransaction({owner,mint,key:'fixture',endpoint:'https://rpc.example',
  fetcher,decodeOrder:()=>decode})};
}
test('missing, zero, frozen or invalid inventory never reaches the builder',async()=>{
 const frozen=structuredClone(held);frozen.result.value[0].account.data.parsed.info.state='frozen';
 for(const inventory of [empty,null,frozen,{error:{code:-1}}]){
  const h=harness({inventory}),x=await h.run();
  assert.deepEqual(h.calls,['getTokenAccountsByOwner']);assert.equal(x.message_built,false);
  assert.equal(x.rpc_fee_lamports,null);assert.equal(x.approvedForTrading,false);
 }
});
test('prepared SELL enforces owner, pair, amount, min-out, slippage and version',()=>{
 for(const upstream of [{...order,taker:mint},{...order,inputMint:WSOL},
  {...order,inAmount:'101'},{...order,otherAmountThreshold:'91'},
  {...order,slippageBps:501},{...order,transactionVersion:1}]){
  assert.equal(classifyPreparedSell(upstream,{owner,mint,amount:'100'}).assembled,false);
 }
 assert.equal(classifyPreparedSell({...order,errorCode:1,error:'parameterized',transaction:''},
  {owner,mint,amount:'100'}).status,'ORDER_INSUFFICIENT_INPUT_FUNDS');
});
test('a valid held-inventory SELL audits network fee and compute budget, never a fill',async()=>{
 const h=harness(),x=await h.run();
 assert.equal(x.message_built,true);assert.equal(x.rpc_fee_lamports,'5100');
 assert.equal(x.fee_breakdown.fee_reconciled,true);
 assert.equal(x.fee_breakdown.calculated_priority_lamports,'100');
 assert.equal(x.status,'SELL_UNSIGNED_MESSAGE_SIMULATED_RESEARCH_ONLY');
 for(const field of ['signed','broadcast','trade_executed','approvedForTrading','executable','costsComplete','fillVerified'])
  assert.equal(x[field],false);
 assert.equal(x.gate_5_of_5,'OPEN');assert.equal(x.cost_ledger.ata_rent,'NOT_ASSESSED_FOR_SELL');
 for(const secret of [owner,mint,'fixture-message',order.transaction,'fixture'])
  assert.equal(JSON.stringify(x).includes(secret),false);
 assert.deepEqual(h.calls,['getTokenAccountsByOwner','order','getFeeForMessage','simulateTransaction','getBalance']);
});
test('foreign message authority or nonzero signatures block all message RPC',async()=>{
 for(const patch of [{researchOwnerIsSigner:false},{allSignaturesZero:false},
  {version:1},{requiredSignatures:0},{messageBytes:1400}]){
  const h=harness({decode:{...decoded,...patch}}),x=await h.run();
  assert.equal(x.message_built,false);assert.deepEqual(h.calls,['getTokenAccountsByOwner','order']);
 }
});
test('failed simulation, missing fee and insufficient native fee stay explicit',async()=>{
 const a=await harness({simError:{InstructionError:[1,'Custom']},native:0}).run();
 assert.equal(a.status,'SELL_UNSIGNED_MESSAGE_RESEARCH_BLOCKED');
 assert.equal(a.simulation,'SIMULATED_WITH_RPC_ERROR');assert.equal(a.native_covers_network_fee,false);
 const b=await harness({fee:null}).run();assert.equal(b.rpc_fee_lamports,null);
 assert.equal(b.cost_coverage,'MISSING');assert.equal(b.native_covers_network_fee,null);
 const c=summarizeSellMessage({decoded,feeRpc:{result:{value:5100}},nativeRpc:{result:{value:1}}});
 assert.equal(c.rpc_fee_lamports,null);assert.equal(c.native_covers_network_fee,null);
});
test('authenticated action uses saved research wallet, own inventory, existing SDK and no broadcast',()=>{
 const edge=readFileSync(new URL('../supabase/functions/pulse-independent-quote/index.ts',import.meta.url),'utf8');
 const block=edge.slice(edge.indexOf('  if(sellReadinessAudit){'),edge.indexOf('  // fetchHistoricalSellReceipt invokes'));
 assert.match(edge,/body\?\.action==="preview_jupiter_v2_sell_transaction"/);
 assert.match(block,/user_id:"eq\."\+user\.id/);assert.match(block,/discoverSellInventory/);
 assert.match(block,/VersionedTransaction\.deserialize/);assert.match(block,/sig\.every/);
 assert.doesNotMatch(block,/service_role|sendTransaction|sendRawTransaction|\.sign\(|Keypair|\/execute/);
});
