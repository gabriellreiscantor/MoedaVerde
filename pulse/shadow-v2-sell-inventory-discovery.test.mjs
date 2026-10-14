import test from 'node:test';
import assert from 'node:assert/strict';
import {selectSellInventory,discoverSellInventory,inspectNativeSolBalance} from '../supabase/functions/pulse-independent-quote/v2-sell-inventory-research.mjs';
import {LEGACY_TOKEN_PROGRAM as LEGACY,TOKEN_2022_PROGRAM as T22} from '../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs';
import {WSOL} from '../supabase/functions/pulse-independent-quote/quote-guard.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v';
const mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const other='Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const rpc=(value=[],slot=123)=>({result:{context:{slot},value}});
const row=(m,raw,program=LEGACY,state='initialized',pubkey='account')=>({pubkey,account:{owner:program,
 executable:false,data:{parsed:{type:'account',info:{owner,mint:m,state,tokenAmount:{amount:raw,decimals:6}}}}}});
const select=(snapshots,observedMints=[mint])=>selectSellInventory({owner,observedMints,snapshots});
test('both program reads distinguish empty SPL token inventory from unknown',()=>{
 const a=select({[LEGACY]:rpc([row(other,'0')]),[T22]:rpc()});
 assert.equal(a.report.status,'SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY');
 assert.equal(a.report.accounts_observed,1);assert.equal(a.report.positive_token_accounts,0);
 assert.equal(a.report.program_reads_complete,true);assert.equal(a.candidates.length,0);
 const b=select({[LEGACY]:rpc()});
 assert.equal(b.report.program_reads_complete,false);assert.equal(b.report.positive_token_accounts,null);
});
test('discover eligible held mint beyond the latest event and keep addresses internal',()=>{
 const a=select({[LEGACY]:rpc([row(other,'10')]),[T22]:rpc([row(mint,'20',T22,'initialized','account2022')])},[other,mint]);
 assert.equal(a.report.eligible_mints,2);assert.equal(a.candidates[1].inventory.token_raw,'20');
 for(const id of [owner,other,mint])assert.equal(JSON.stringify(a.report).includes(id),false);
});
test('unobserved holdings and wrapped SOL do not become a Pulse candidate',()=>{
 const a=select({[LEGACY]:rpc([row(other,'10'),row(WSOL,'20',LEGACY,'initialized','wsol')]),[T22]:rpc()});
 assert.equal(a.report.status,'SELL_BLOCKED_NO_ELIGIBLE_OBSERVED_INVENTORY');
 assert.equal(a.report.positive_token_accounts,2);assert.equal(a.candidates.length,0);
});
test('frozen, foreign-owner, duplicate, truncated and incomparable snapshots block',()=>{
 const frozen=select({[LEGACY]:rpc([row(mint,'10',LEGACY,'frozen')]),[T22]:rpc()});
 assert.equal(frozen.report.frozen_observed_mints,1);assert.equal(frozen.candidates.length,0);
 for(const snapshots of [
  {[LEGACY]:rpc([row(mint,'10'),row(mint,'10')]),[T22]:rpc()},
  {[LEGACY]:rpc(),[T22]:rpc([],500)},
  {[LEGACY]:rpc(Array.from({length:65},(_,i)=>row(mint,'10',LEGACY,'initialized',String(i)))),[T22]:rpc()},
  {[LEGACY]:{error:{code:-1}},[T22]:rpc()}
 ]){
  const a=select(snapshots);assert.equal(a.report.program_reads_complete,false);assert.equal(a.candidates.length,0);
 }
 const foreign=row(mint,'10');foreign.account.data.parsed.info.owner=other;
 assert.equal(select({[LEGACY]:rpc([foreign]),[T22]:rpc()}).report.program_reads_complete,false);
});
test('discovery reads both token programs and native SOL without requesting an order',async()=>{
 let n=0;const methods=[];
 const fetcher=async(_,opts)=>{const b=JSON.parse(opts.body);methods.push(b.method);
  assert.equal(b.params[0],owner);
  if(b.method==='getBalance'){
   assert.deepEqual(b.params[1],{commitment:'confirmed'});
   n++;return {ok:true,json:async()=>rpc(50000000)};
  }
  assert.equal(b.method,'getTokenAccountsByOwner');
  assert.ok([LEGACY,T22].includes(b.params[1].programId));
  n++;return {ok:true,json:async()=>rpc()};};
 const a=await discoverSellInventory({owner,observedMints:[mint],endpoint:'https://rpc.example',fetcher});
 assert.equal(n,3);assert.deepEqual(methods,['getTokenAccountsByOwner','getTokenAccountsByOwner','getBalance']);
 assert.equal(a.report.program_reads_complete,true);
 assert.equal(a.report.native_sol.sol,'0.050000000');
 assert.equal(a.report.native_sol.balance_proven,true);
 assert.equal(a.report.status,'SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY');
 assert.equal(a.report.eligible_mints,0);assert.equal(a.candidates.length,0);
 assert.equal(a.report.approvedForTrading,false);assert.equal(a.report.trade_executed,false);
 assert.equal(Number.isNaN(Date.parse(a.report.native_sol.observed_at)),false);
 const b=await discoverSellInventory({owner,observedMints:[mint],endpoint:'https://rpc.example',fetcher,
  now:(()=>{let calls=0;return ()=>calls++===0?0:20000;})()});
 assert.equal(b.report.status,'SELL_WALLET_INVENTORY_STALE');assert.equal(b.candidates.length,0);
 assert.equal(b.report.native_sol.status,'NATIVE_SOL_BALANCE_STALE');
 assert.equal(b.report.native_sol.balance_proven,false);assert.equal(b.report.native_sol.lamports,null);
});
test('native lamports are exact and separate from SELL inventory and unmeasured costs',()=>{
 const n=inspectNativeSolBalance(rpc(1234567890));
 assert.equal(n.status,'NATIVE_SOL_BALANCE_OBSERVED');assert.equal(n.sol,'1.234567890');
 assert.equal(n.lamports,'1234567890');assert.equal(n.sell_token_inventory_proven,false);
 assert.equal(n.sell_fee_affordability,'NOT_ASSESSED');
 const zero=inspectNativeSolBalance(rpc(0));
 assert.equal(zero.status,'NATIVE_SOL_BALANCE_ZERO');assert.equal(zero.balance_proven,true);
 assert.equal(zero.sol,'0.000000000');
});
test('unavailable, malformed and unsafe native balances remain unknown instead of zero',()=>{
 for(const r of [null,{error:{code:429}},rpc(null),rpc('50000000'),rpc(-1),
  rpc(0.5),rpc(Number.MAX_SAFE_INTEGER+1),rpc(1,0)]){
  const n=inspectNativeSolBalance(r);assert.equal(n.status,'NATIVE_SOL_BALANCE_UNVERIFIED');
  assert.equal(n.balance_proven,false);assert.equal(n.lamports,null);assert.equal(n.sol,null);
 }
});
test('native read failure does not erase proven tokens or invent a SOL zero',async()=>{
 const fetcher=async(_,opts)=>{
  const b=JSON.parse(opts.body);
  if(b.method==='getBalance')throw Error('unavailable');
  return {ok:true,json:async()=>rpc(b.params[1].programId===LEGACY?[row(mint,'10')]:[])};
 };
 const a=await discoverSellInventory({owner,observedMints:[mint],endpoint:'https://rpc.example',fetcher});
 assert.equal(a.report.program_reads_complete,true);assert.equal(a.report.eligible_mints,1);
 assert.equal(a.candidates[0].inventory.token_raw,'10');
 assert.equal(a.report.native_sol.balance_proven,false);assert.equal(a.report.native_sol.lamports,null);
 assert.equal(a.report.approvedForTrading,false);
});
test('positive native SOL does not turn missing token reads into a proven empty inventory',()=>{
 const a=selectSellInventory({owner,observedMints:[mint],snapshots:{[LEGACY]:rpc()},
  nativeSnapshot:rpc(50000000)});
 assert.equal(a.report.native_sol.balance_proven,true);assert.equal(a.report.native_sol.sol,'0.050000000');
 assert.equal(a.report.program_reads_complete,false);assert.equal(a.report.positive_token_accounts,null);
 assert.equal(a.candidates.length,0);
 for(const id of [owner,mint])assert.equal(JSON.stringify(a.report).includes(id),false);
});
test('invalid discovery input never makes an RPC request',async()=>{
 let requests=0;
 const a=await discoverSellInventory({owner:'invalid',observedMints:[mint],endpoint:'https://rpc.example',
  fetcher:async()=>{requests++;throw Error('should not be called');}});
 assert.equal(requests,0);
 assert.equal(a.report.status,'SELL_DISCOVERY_SOURCE_INVALID');
 assert.equal(a.report.native_sol.balance_proven,false);assert.equal(a.candidates.length,0);
});
