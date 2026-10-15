import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@solana/web3.js';
import bs58 from 'bs58';
import {auditSimulationCash,summarizeMessageCosts} from '../supabase/functions/pulse-independent-quote/v2-simulation-cash-audit.mjs';
import {createSimulationCashContext} from '../supabase/functions/pulse-independent-quote/v2-atomic-roundtrip-compiler.mjs';
import {ATA_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs';
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-mint-research.mjs';
import {JUPITER_SWAP_PROGRAM} from '../supabase/functions/pulse-independent-quote/v2-atomic-roundtrip-research.mjs';
import {WSOL} from '../supabase/functions/pulse-independent-quote/quote-guard.mjs';
const owner='6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v',
 mint='BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump';
const publicKey=x=>new sdk.PublicKey(x),pool=new sdk.PublicKey(new Uint8Array(32).fill(3)).toBase58();
const derive=(m,p)=>sdk.PublicKey.findProgramAddressSync([owner,p,m].map(x=>publicKey(x).toBytes()),publicKey(ATA_PROGRAM))[0].toBase58();
const wrapped=derive(WSOL,SPL_TOKEN_PROGRAM),held=derive(mint,TOKEN_2022_PROGRAM);
const create=(m,p)=>new sdk.TransactionInstruction({programId:publicKey(ATA_PROGRAM),data:Buffer.from([1]),
 keys:[owner,derive(m,p),owner,m,sdk.SystemProgram.programId.toBase58(),p].map((x,i)=>({pubkey:publicKey(x),isSigner:i===0,isWritable:i<2}))});
const close=()=>new sdk.TransactionInstruction({programId:publicKey(SPL_TOKEN_PROGRAM),data:Buffer.from([9]),
 keys:[wrapped,owner,owner].map((x,i)=>({pubkey:publicKey(x),isSigner:i===2,isWritable:i<2}))});
const swap=()=>new sdk.TransactionInstruction({programId:publicKey(JUPITER_SWAP_PROGRAM),data:Buffer.from([1]),
 keys:[owner,wrapped,pool,held,WSOL,mint,ATA_PROGRAM,SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM,sdk.SystemProgram.programId.toBase58()]
 .map((x,i)=>({pubkey:publicKey(x),isSigner:i===0,isWritable:i<4}))});
function context(instructions,lookupTables=[]){
 const message=new sdk.TransactionMessage({payerKey:publicKey(owner),recentBlockhash:owner,instructions}).compileToV0Message(lookupTables);
 return createSimulationCashContext(sdk,{owner,transaction:new sdk.VersionedTransaction(message),lookupTables});
}
const parsed=(programId,type,info,stackHeight=2)=>({programId,parsed:{type,info},stackHeight});
const created=(address,n,p,stackHeight=2)=>parsed(sdk.SystemProgram.programId.toBase58(),'createAccount',
 {source:owner,newAccount:address,lamports:n,space:p===SPL_TOKEN_PROGRAM?165:170,owner:p},stackHeight);
const transfer=(source,destination,n)=>parsed(SPL_TOKEN_PROGRAM,'transferChecked',
 {source,destination,mint:WSOL,tokenAmount:{amount:String(n),decimals:9,uiAmount:null}});
function tokenRow(c,address,m,p,n='0'){
 return {accountIndex:c.accountKeys.indexOf(address),mint:m,owner,programId:p,
  uiTokenAmount:{amount:n,decimals:m===WSOL?9:6,uiAmount:null}};
}
function fixture({lookup=false}={}){
 const tables=lookup?[new sdk.AddressLookupTableAccount({key:publicKey(new sdk.PublicKey(new Uint8Array(32).fill(8)).toBase58()),
  state:{deactivationSlot:18446744073709551615n,lastExtendedSlot:100,lastExtendedSlotStartIndex:0,
   authority:publicKey(owner),addresses:[wrapped,pool,held].map(publicKey)}})]:[];
 const c=context([create(WSOL,SPL_TOKEN_PROGRAM),create(mint,TOKEN_2022_PROGRAM),
  sdk.SystemProgram.transfer({fromPubkey:publicKey(owner),toPubkey:publicKey(wrapped),lamports:10000000}),
  swap(),close(),create(WSOL,SPL_TOKEN_PROGRAM),swap(),close()],tables);
 const pre=c.accountKeys.map(x=>x===owner?100000000:x===pool?1000000000:[wrapped,held].includes(x)?0:1);
 const post=pre.map((n,i)=>c.accountKeys[i]===owner?n-1905000:c.accountKeys[i]===pool?n+300000:c.accountKeys[i]===held?1600000:n);
 const value={err:null,fee:5000,preBalances:pre,postBalances:post,loadedAddresses:c.loadedAddresses,
  preTokenBalances:[tokenRow(c,pool,WSOL,SPL_TOKEN_PROGRAM,'998500000')],
  postTokenBalances:[tokenRow(c,pool,WSOL,SPL_TOKEN_PROGRAM,'998800000'),tokenRow(c,held,mint,TOKEN_2022_PROGRAM,'200000')],
  innerInstructions:[{index:0,instructions:[created(wrapped,1500000,SPL_TOKEN_PROGRAM)]},
   {index:1,instructions:[created(held,1600000,TOKEN_2022_PROGRAM)]},
   {index:3,instructions:[transfer(wrapped,pool,10000000)]},
   {index:5,instructions:[created(wrapped,1500000,SPL_TOKEN_PROGRAM)]},
   {index:6,instructions:[transfer(pool,wrapped,9700000)]}]};
 const simulationRpc={result:{context:{slot:123},value}};
 return {c,value,simulationRpc,audit:()=>auditSimulationCash({context:c,simulationRpc,feeLamports:5000})};
}
test('same-bank native cash conserves fee and separates retained ATA capital from the roundtrip remainder',()=>{
 const {audit}=fixture(),r=audit();
 assert.equal(r.status,'VM_NATIVE_BALANCES_RECONCILED');assert.equal(r.balances_reconciled,true);
 assert.equal(r.trace_reconciled,true);assert.equal(r.owner_native_cash_debit_lamports,'1905000');
 assert.equal(r.network_fee_lamports,'5000');assert.equal(r.owned_ata_address_lamports_delta,'1600000');
 assert.equal(r.owner_cash_debit_less_fee_and_ata_delta,'300000');
 assert.match(r.remainder_scope,/NOT_A_FEE_OR_PNL/);
});
test('wrapped SOL close returns separate funded account capital from swap proceeds without double counting rent',()=>{
 const r=fixture().audit(),m=r.known_movements;
 assert.equal(m.owner_ata_funding_lamports,'4600000');
 assert.equal(m.owner_close_account_returns_lamports,'12700000');
 assert.equal(m.owner_message_funded_ata_returns_lamports,'3000000');
 assert.equal(m.owner_close_return_beyond_message_ata_funding_lamports,'9700000');
 assert.equal(m.owner_outgoing_lamports,'14600000');assert.equal(m.owner_incoming_lamports,'12700000');
 assert.equal(m.reconstructed_owner_peak_debit_lamports,'13105000');
 assert.match(m.peak_scope,/KNOWN_MOVEMENTS_ONLY/);
});
test('compiled inner System instruction indexes and base58 data resolve against the exact SDK message',()=>{
 const f=fixture(),ix=sdk.SystemProgram.createAccount({fromPubkey:publicKey(owner),newAccountPubkey:publicKey(wrapped),
  lamports:1500000,space:165,programId:publicKey(SPL_TOKEN_PROGRAM)});
 f.value.innerInstructions[0].instructions[0]={programIdIndex:f.c.accountKeys.indexOf(ix.programId.toBase58()),
  accounts:ix.keys.map(x=>f.c.accountKeys.indexOf(x.pubkey.toBase58())),data:bs58.encode(ix.data),stackHeight:2};
 assert.equal(f.audit().trace_reconciled,true);
 f.value.innerInstructions[0].instructions[0].data='0 invalid '+owner;
 assert.equal(f.audit().trace_reconciled,false);
 assert.equal(JSON.stringify(f.audit()).includes(owner),false);
});
test('unchecked native token transfers require WSOL identity and decoded raw transfer data is reconciled once',()=>{
 const f=fixture();f.value.innerInstructions[2].instructions[0]=parsed(SPL_TOKEN_PROGRAM,'transfer',
  {source:wrapped,destination:pool,amount:'10000000'});
 const bytes=Buffer.alloc(9);bytes[0]=3;bytes.writeBigUInt64LE(9700000n,1);
 f.value.innerInstructions[4].instructions[0]={programId:SPL_TOKEN_PROGRAM,
  accounts:[pool,wrapped,owner],data:bs58.encode(bytes),stackHeight:2};
 assert.equal(f.audit().trace_reconciled,true);
 f.value.preTokenBalances=[];f.value.postTokenBalances=f.value.postTokenBalances.filter(x=>x.mint!==WSOL);
 // The transient owner's WSOL ATA was verified by the successful create call.
 assert.equal(f.audit().trace_reconciled,true);
});
test('unchecked transfers between transient WSOL ATAs use verified create provenance without token snapshot rows',()=>{
 const f=fixture();f.value.preTokenBalances=[];f.value.postTokenBalances=f.value.postTokenBalances.filter(x=>x.mint!==WSOL);
 f.value.innerInstructions[2].instructions[0]=parsed(SPL_TOKEN_PROGRAM,'transfer',
  {source:wrapped,destination:pool,amount:'10000000'});
 f.value.innerInstructions[4].instructions[0]=parsed(SPL_TOKEN_PROGRAM,'transfer',
  {source:pool,destination:wrapped,amount:'9700000'});
 const r=f.audit();assert.equal(r.trace_reconciled,true);
 assert.equal(r.known_movements.owner_message_funded_ata_returns_lamports,'3000000');
 assert.equal(r.known_movements.owner_close_return_beyond_message_ata_funding_lamports,'9700000');
});
test('an unchecked transfer without verified account mint provenance stays unclassified',()=>{
 const c=context([swap()]),pre=c.accountKeys.map(x=>x===owner?100000000:1000000),post=[...pre];
 post[0]-=5000;post[c.accountKeys.indexOf(wrapped)]-=1000;post[c.accountKeys.indexOf(pool)]+=1000;
 const simulationRpc={result:{context:{slot:123},value:{err:null,fee:5000,preBalances:pre,postBalances:post,
  innerInstructions:[{index:0,instructions:[parsed(SPL_TOKEN_PROGRAM,'transfer',
   {source:wrapped,destination:pool,amount:'1000'})]}]}}};
 const r=auditSimulationCash({context:c,simulationRpc,feeLamports:5000});
 assert.equal(r.balances_reconciled,true);assert.equal(r.trace_reconciled,false);
 assert.equal(r.unmatched_balance_accounts,2);
});
test('large opaque CPI events do not count as decoded financial instructions or erase otherwise reconciled movements',()=>{
 const f=fixture(),event={programId:JUPITER_SWAP_PROGRAM,accounts:[],data:bs58.encode(new Uint8Array(500).fill(17)),stackHeight:2};
 f.value.innerInstructions[2].instructions.push(event);
 const r=f.audit();assert.equal(r.trace_reconciled,true);
 assert.ok(r.trace_diagnostics.opaque_program_instructions>=1);
 assert.equal(r.known_movements.movements,fixture().audit().known_movements.movements);
 assert.equal(r.trace_diagnostics.invalid_inner_instructions,0);
 f.value.postBalances[0]-=1000;f.value.postBalances[f.c.accountKeys.indexOf(pool)]+=1000;
 assert.equal(f.audit().trace_reconciled,false);
 assert.equal(f.audit().trace_diagnostics.unmatched_balance_accounts,2);
 f.value.postBalances[0]+=1000;f.value.postBalances[f.c.accountKeys.indexOf(pool)]-=1000;
 event.data='0invalid';assert.equal(f.audit().trace_reconciled,false);
 assert.equal(f.audit().trace_diagnostics.invalid_inner_instructions,1);
 event.data='1'.repeat(11201);assert.equal(f.audit().trace_reconciled,false);
});
test('verified ALTs preserve the balance index order and an RPC lookup-order mismatch is rejected',()=>{
 const f=fixture({lookup:true});assert.equal(f.audit().trace_reconciled,true);
 assert.ok(f.c.loadedAddresses.writable.length>1);
 f.value.loadedAddresses={...f.value.loadedAddresses,writable:[...f.value.loadedAddresses.writable].reverse()};
 assert.equal(f.audit().status,'VM_CASH_LOOKUP_ORDER_MISMATCH');
});
test('inner-only ATA creation is derived and attributed from the nested instruction rather than top-level counts',()=>{
 const c=context([swap()]);const pre=c.accountKeys.map(x=>x===owner?100000000:0),post=[...pre];
 post[0]-=1605000;post[c.accountKeys.indexOf(held)]=1600000;
 const simulationRpc={result:{context:{slot:123},value:{err:null,fee:5000,preBalances:pre,postBalances:post,
  preTokenBalances:[],postTokenBalances:[tokenRow(c,held,mint,TOKEN_2022_PROGRAM)],
  innerInstructions:[{index:0,instructions:[{programId:ATA_PROGRAM,accounts:
   [owner,held,owner,mint,sdk.SystemProgram.programId.toBase58(),TOKEN_2022_PROGRAM],data:'2',stackHeight:2},
   created(held,1600000,TOKEN_2022_PROGRAM,3)]}]}}};
 const r=auditSimulationCash({context:c,simulationRpc,feeLamports:'5000'});
 assert.equal(r.trace_reconciled,true);assert.equal(r.known_movements.verified_atas,1);
 assert.equal(r.known_movements.owner_ata_funding_lamports,'1600000');
 assert.equal(r.owned_ata_address_lamports_delta,'1600000');assert.equal(r.owner_cash_debit_less_fee_and_ata_delta,'0');
});
test('parsed ATA creation and funding top-up do not pretend the pre-funded lamports were paid in this message',()=>{
 const c=context([swap()]);const pre=c.accountKeys.map(x=>x===owner?100000000:x===held?1:0),post=[...pre];
 post[0]-=1604999;post[c.accountKeys.indexOf(held)]=1600000;
 const simulationRpc={result:{context:{slot:123},value:{err:null,fee:5000,preBalances:pre,postBalances:post,
  postTokenBalances:[tokenRow(c,held,mint,TOKEN_2022_PROGRAM)],innerInstructions:[{index:0,instructions:[
   parsed(ATA_PROGRAM,'createIdempotent',{source:owner,account:held,wallet:owner,mint,
    systemProgram:sdk.SystemProgram.programId.toBase58(),tokenProgram:TOKEN_2022_PROGRAM}),
   parsed(sdk.SystemProgram.programId.toBase58(),'transfer',{source:owner,destination:held,lamports:1599999},3)]}]}}};
 const r=auditSimulationCash({context:c,simulationRpc,feeLamports:5000});
 assert.equal(r.trace_reconciled,true);assert.equal(r.known_movements.owner_ata_funding_lamports,'1599999');
 assert.equal(r.owned_ata_address_lamports_delta,'1599999');
});
test('missing inner instructions preserve VM net cash but cannot prove gross returns or peak funding',()=>{
 const f=fixture();f.value.innerInstructions=null;const r=f.audit();
 assert.equal(r.balances_reconciled,true);assert.equal(r.owner_native_cash_debit_lamports,'1905000');
 assert.equal(r.trace_reconciled,false);assert.equal(r.trace_status,'VM_INNER_INSTRUCTIONS_UNAVAILABLE');
 assert.equal(r.known_movements.owner_close_account_returns_lamports,null);
 assert.equal(r.known_movements.reconstructed_owner_peak_debit_lamports,null);
});
test('unmodeled direct native debit remains visible in same-bank cash and prevents trace reconciliation',()=>{
 const f=fixture();f.value.postBalances[0]-=1000;f.value.postBalances[f.c.accountKeys.indexOf(pool)]+=1000;
 const r=f.audit();assert.equal(r.balances_reconciled,true);assert.equal(r.trace_reconciled,false);
 assert.equal(r.owner_native_cash_debit_lamports,'1906000');assert.equal(r.unmatched_balance_accounts,2);
 assert.equal(r.known_movements.owner_close_account_returns_lamports,null);
 assert.equal(r.trace_diagnostics.unmatched_accounts.find(x=>x.role==='FEE_PAYER').unexplained_net_delta_lamports,'-1000');
 assert.equal(r.trace_diagnostics.unmatched_accounts.reduce((n,x)=>n+BigInt(x.unexplained_net_delta_lamports),0n),0n);
 assert.equal(JSON.stringify(r.trace_diagnostics).includes(owner),false);
});
test('native funding of a non-ATA address stays separate from ATA capital and does not imply recoverable rent',()=>{
 const c=context([swap()]),n=1346200,pre=c.accountKeys.map(x=>x===owner?100000000:0),post=[...pre];
 post[0]-=n+5000;post[c.accountKeys.indexOf(pool)]=n;
 const simulationRpc={result:{context:{slot:123},value:{err:null,fee:5000,preBalances:pre,postBalances:post,
  innerInstructions:[{index:0,instructions:[parsed(sdk.SystemProgram.programId.toBase58(),'createAccount',
   {source:owner,newAccount:pool,lamports:n,space:137,owner:JUPITER_SWAP_PROGRAM})]}]}}};
 const r=auditSimulationCash({context:c,simulationRpc,feeLamports:5000});assert.equal(r.trace_reconciled,true);
 assert.equal(r.known_movements.owner_other_account_creation_lamports,String(n));
 assert.equal(r.owner_funded_other_account_address_lamports_delta,String(n));
 assert.equal(r.owner_cash_debit_less_fee_and_funded_address_deltas,'0');
 assert.match(r.other_funded_address_scope,/NOT_PROOF_OF_RECOVERABILITY/);
});
test('failed SELL simulation never supplies an execution cash ledger from rolled-back balances',()=>{
 const f=fixture();f.value.err={InstructionError:[3,{Custom:6025}]};const r=f.audit();
 assert.equal(r.status,'VM_CASH_FAILED_SIMULATION_NOT_A_COMPLETED_SELL');
 assert.equal(r.owner_native_cash_debit_lamports,null);assert.equal(r.balances_reconciled,false);
 assert.equal(r.network_fee_lamports,null);
});
test('missing, unsafe or mismatched fee and balance arrays stay unknown instead of zero',()=>{
 for(const mutate of [v=>delete v.preBalances,v=>v.postBalances.pop(),v=>v.fee=6000,
  v=>v.preBalances[0]=Number.MAX_SAFE_INTEGER+1,v=>v.postBalances[0]=-1,
  v=>v.postBalances[0]+=1]){
  const f=fixture();mutate(f.value);const r=f.audit();assert.equal(r.balances_reconciled,false);
  assert.equal(r.owner_native_cash_debit_lamports,null);
 }
});
test('readonly account balance changes are rejected even when aggregate native conservation matches',()=>{
 const f=fixture(),i=f.c.writable.findIndex(x=>!x);f.value.postBalances[i]+=1;f.value.postBalances[0]-=1;
 assert.equal(f.audit().status,'VM_CASH_READONLY_BALANCE_CHANGED');
});
test('missing or mismatched post-token identity cannot label the ATA balance delta as verified capital',()=>{
 for(const change of [row=>delete row.owner,row=>row.mint=WSOL,row=>row.programId=SPL_TOKEN_PROGRAM]){
  const f=fixture();change(f.value.postTokenBalances.find(x=>x.mint===mint));const r=f.audit();
  assert.equal(r.balances_reconciled,true);assert.equal(r.owned_ata_address_lamports_delta,null);
  assert.equal(r.owner_cash_debit_less_fee_and_ata_delta,null);
 }
});
test('ambiguous token identity and wrong native decimals cannot certify a cash trace',()=>{
 const duplicate=fixture();duplicate.value.postTokenBalances.push({...duplicate.value.postTokenBalances.find(x=>x.mint===mint)});
 assert.equal(duplicate.audit().trace_reconciled,false);assert.equal(duplicate.audit().owned_ata_address_lamports_delta,null);
 const changed=fixture();changed.value.postTokenBalances.find(x=>x.mint===WSOL).mint=mint;
 assert.equal(changed.audit().trace_reconciled,false);
 const decimals=fixture();decimals.value.innerInstructions[2].instructions[0].parsed.info.tokenAmount.decimals=6;
 assert.equal(decimals.audit().trace_reconciled,false);
 assert.equal(decimals.audit().known_movements.owner_close_account_returns_lamports,null);
});
test('duplicate inner groups, invalid stack heights and foreign program payloads cannot be silently double-counted',()=>{
 for(const change of [v=>v.innerInstructions.push(v.innerInstructions[0]),
  v=>v.innerInstructions[0].instructions[0].stackHeight=7,
  v=>v.innerInstructions[0].instructions[0].programId=mint]){
  const f=fixture();change(f.value);const r=f.audit();
  assert.equal(r.balances_reconciled,true);assert.equal(r.trace_reconciled,false);
  assert.equal(r.known_movements.owner_message_funded_ata_returns_lamports,null);
 }
});
test('cost summary uses the network total once and keeps stake, conditional reserves and VM cash in different fields',()=>{
 const cashAudit=fixture().audit();
 const costAudit={ata_accounts:{total_conditional_ata_reserve_lamports:'3100000'},lifecycle:{peak_rent_only_lamports:'3100000'}};
 const s=summarizeMessageCosts({feeLamports:5000,costAudit,cashAudit,stakeLamports:'10000000',nativeLamports:'100000000'});
 assert.equal(s.stake_plus_network_and_conditional_rent_lamports,'13105000');
 assert.equal(s.vm_owner_cash_debit_lamports,'1905000');assert.equal(s.vm_cash_debit_less_fee_and_ata_delta,'300000');
 assert.equal(s.priority_is_part_of_network_total,true);assert.equal(s.additional_venue_fees_subtracted_from_quotes,false);
 assert.equal(s.isolated_sell_fee_added_to_atomic_fee,false);assert.equal(s.costsComplete,false);
});
test('unknown reserve, omitted SELL stake and insufficient known-component budget do not become affordable zero-cost execution',()=>{
 const missing=summarizeMessageCosts({feeLamports:5000,stakeLamports:'10000000'});
 assert.equal(missing.stake_plus_network_and_conditional_rent_lamports,null);
 assert.equal(missing.prior_native_snapshot_covers_known_components,null);
 const s=summarizeMessageCosts({feeLamports:5000,stakeLamports:'10000000',nativeLamports:'1',
  costAudit:{lifecycle:{peak_rent_only_lamports:'0'}}});
 assert.equal(s.prior_native_snapshot_covers_known_components,false);assert.equal(s.approvedForTrading,false);
});
test('cash and cost reports emit only aggregate values and retain all trading flags false',()=>{
 const r=fixture().audit(),s=summarizeMessageCosts({feeLamports:5000,cashAudit:r});
 for(const x of [r,s]){
  for(const value of [owner,mint,pool,wrapped,held])assert.equal(JSON.stringify(x).includes(value),false);
  for(const flag of ['costsComplete','fillVerified','approvedForTrading','actual_paid'])assert.equal(x[flag],false);
 }
});
