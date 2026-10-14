import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectSellInventory,researchSellReadiness} from '../supabase/functions/pulse-independent-quote/v2-sell-readiness.mjs';
import {LEGACY_TOKEN_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v';
const mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const empty={result:{context:{slot:123},value:[]}};
const row={pubkey:'Account',account:{executable:false,owner:LEGACY_TOKEN_PROGRAM,
 data:{parsed:{type:'account',info:{owner,mint,state:'initialized',
 tokenAmount:{amount:'100',decimals:6}}}}}};
const held={result:{context:{slot:123},value:[row]}};
const response=body=>({ok:true,json:async()=>body});
test('missing RPC is UNKNOWN; observed empty inventory is a zero balance',()=>{
 assert.equal(inspectSellInventory(null,{owner,mint}).token_raw,null);
 const x=inspectSellInventory(empty,{owner,mint});
 assert.equal(x.token_raw,'0');assert.equal(x.balance_proven,true);
 assert.equal(x.status,'SELL_BLOCKED_NO_TOKEN_INVENTORY');
});
test('foreign owner/mint, wrong program, duplicate accounts and frozen tokens block',()=>{
 for(const mutate of [x=>x.account.data.parsed.info.owner='foreign',
  x=>x.account.data.parsed.info.mint='foreign',x=>x.account.owner='foreign',
  x=>x.account.data.parsed.info.tokenAmount.amount='-1']){
  const x=structuredClone(row);mutate(x);
  assert.equal(inspectSellInventory({result:{context:{slot:123},value:[x]}},{owner,mint}).balance_proven,false);
 }
 assert.equal(inspectSellInventory({result:{context:{slot:123},value:[row,row]}},{owner,mint}).balance_proven,false);
 const x=structuredClone(held);x.result.value[0].account.data.parsed.info.state='frozen';
 assert.equal(inspectSellInventory(x,{owner,mint}).status,'SELL_BLOCKED_FROZEN_INVENTORY');
});
test('zero inventory cannot reach Jupiter, build, signing or broadcast',async()=>{
 const calls=[];
 const x=await researchSellReadiness({owner,mint,endpoint:'https://rpc.example',key:'fixture',
  fetcher:async(url,opts)=>{calls.push({url,opts});return response(empty);}});
 assert.equal(calls.length,1);
 assert.equal(JSON.parse(calls[0].opts.body).method,'getTokenAccountsByOwner');
 assert.equal(x.quote_status,'NOT_REQUESTED');assert.equal(x.rpc_fee_lamports,null);
 assert.equal(x.message_built,false);assert.equal(x.approvedForTrading,false);
});
test('held inventory quotes ExactIn without taker and remains non-executable',async()=>{
 let count=0;
 const x=await researchSellReadiness({owner,mint,endpoint:'https://rpc.example',key:'fixture',
  fetcher:async(url)=>{
   if(count++===0)return response(held);
   const u=new URL(url);assert.equal(u.searchParams.has('taker'),false);
   assert.equal(u.searchParams.get('amount'),'100');
   return response({inputMint:mint,outputMint:u.searchParams.get('outputMint'),
    inAmount:'100',outAmount:'90',otherAmountThreshold:'89',router:'metis',
    swapMode:'ExactIn',slippageBps:100});
  }});
 assert.equal(x.status,'SELL_HELD_INVENTORY_QUOTE_ONLY');
 assert.equal(x.cost_coverage,'PARTIAL');assert.equal(x.rpc_fee_lamports,null);
 assert.equal(x.costsComplete,false);assert.equal(x.fillVerified,false);
 assert.equal(x.gate_5_of_5,'OPEN');assert.equal(x.executable,false);
 for(const secret of [owner,mint,'fixture'])assert.equal(JSON.stringify(x).includes(secret),false);
});
test('provider errors and stale inventory do not produce valid quotes',async()=>{
 for(const kind of ['http','error','stale']){
  let n=0;
  const x=await researchSellReadiness({owner,mint,endpoint:'https://rpc.example',key:'fixture',
   now:()=>n>1&&kind==='stale'?20000:0,
   fetcher:async()=>{if(n++===0)return response(held);
    if(kind==='http')return {ok:false,status:429};
    return response({error:'no route'});}});
  assert.equal(x.router,null);assert.equal(x.approvedForTrading,false);
  assert.equal(x.message_built,false);
 }
});
test('SELL endpoint is authenticated, saved-wallet RLS scoped, no client inventory',()=>{
 const edge=readFileSync(new URL('../supabase/functions/pulse-independent-quote/index.ts',import.meta.url),'utf8');
 const block=edge.slice(edge.indexOf('  if(sellReadinessAudit){'),edge.indexOf('  // fetchHistoricalSellReceipt invokes'));
 assert.match(block,/user_id:"eq\."\+user\.id/);
 assert.match(block,/pulse_research_wallets/);
 assert.match(block,/is_default:"eq.true"/);
 assert.doesNotMatch(block,/service_role|sendTransaction|sendRawTransaction|\.sign\(|\/execute|body\.research_taker/);
 assert.ok(edge.indexOf('/auth/v1/user')<edge.indexOf('  if(sellReadinessAudit){'));
});
