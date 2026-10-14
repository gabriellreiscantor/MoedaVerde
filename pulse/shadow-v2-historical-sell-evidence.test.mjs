import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {auditHistoricalSellReceipt,summarizeHistoricalSellSamples,fetchHistoricalSellReceipt}
 from "../supabase/functions/pulse-independent-quote/v2-historical-sell-evidence.mjs";
const wallet="6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v";
const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
const signature="3".repeat(88);
const event={provider:"pumpdev",side:"SELL",wallet,mint,signature};
const receipt={
 slot:350012345,
 transaction:{signatures:[signature],message:{accountKeys:[
  {pubkey:wallet,signer:true},{pubkey:"OtherPublicKey",signer:false}]}},
 meta:{err:null,fee:5999,computeUnitsConsumed:116326,
  preTokenBalances:[{accountIndex:1,mint,owner:wallet,
   uiTokenAmount:{amount:"1000000"}}],
  postTokenBalances:[{accountIndex:1,mint,owner:wallet,
   uiTokenAmount:{amount:"300000"}}]}
};
test("observed confirmed on-chain token decrease and fee, no wallet/mint/signature leaked",()=>{
 const x=auditHistoricalSellReceipt(event,receipt);
 assert.equal(x.status,"CONFIRMED_HISTORICAL_TOKEN_DECREASE");
 assert.equal(x.chain_fee_paid_lamports,"5999");
 assert.equal(x.wallet_signed,true);
 assert.equal(x.wallet_pays_transaction_fee,true);
 assert.equal(x.token_decrease_proved,true);
 assert.equal(x.successful_sell_observed,true);
 assert.equal(x.route,"NOT_IDENTIFIED_AS_JUPITER_V2");
 assert.equal(x.approvedForTrading,false);
 assert.equal(x.trade_executed_by_moedaverde,false);
 for(const secret of [wallet,mint,signature])
  assert.equal(JSON.stringify(x).includes(secret),false);
});
test("failed transaction, invalid signer or signature cannot be called successful SELL",()=>{
 for(const [e,tx] of [
  [event,{...receipt,meta:{...receipt.meta,err:{InstructionError:[0,"Custom"]}}}],
  [event,{...receipt,transaction:{...receipt.transaction,signatures:["different"]}}],
  [event,{...receipt,transaction:{...receipt.transaction,message:{accountKeys:[
   {pubkey:wallet,signer:false}]}}}],
  [{...event,side:"BUY"},receipt],
  [event,null]
 ]){
  const x=auditHistoricalSellReceipt(e,tx);
  assert.equal(x.successful_sell_observed,false);
  assert.equal(x.chain_fee_paid_lamports,null);
  assert.equal(x.approvedForTrading,false);
 }
});
test("missing post-token data is unknown, not zero; fees observed but sell unproven",()=>{
 const x=auditHistoricalSellReceipt(event,{...receipt,
  meta:{...receipt.meta,postTokenBalances:[]}});
 assert.equal(x.status,"CONFIRMED_HISTORICAL_TX_SELL_AMOUNT_UNVERIFIED");
 assert.equal(x.chain_fee_paid_lamports,"5999");
 assert.equal(x.token_decrease_proved,false);
});
test("aggregation cannot relabel historical pumpdev SELL as Jupiter future executable",()=>{
 const a=auditHistoricalSellReceipt(event,receipt);
 const b=auditHistoricalSellReceipt(event,{...receipt,meta:{...receipt.meta,fee:7000}});
 const no=auditHistoricalSellReceipt(event,null);
 const report=summarizeHistoricalSellSamples([a,b,no]);
 assert.equal(report.status,"HISTORICAL_SELL_CHAIN_EVIDENCE_FOUND");
 assert.equal(report.historical_sell_candidates_checked,3);
 assert.equal(report.historical_successful_token_decreases,2);
 assert.equal(report.measured_network_fee_min_lamports,"5999");
 assert.equal(report.measured_network_fee_max_lamports,"7000");
 assert.equal(report.jupiter_v2_sell_fee_measured,false);
 assert.equal(report.wallet_specific_future_sell_executable,false);
 assert.equal(report.realized_moedaverde_pnl,false);
});
test("endpoint uses RLS user and historical SELL only; no signing/broadcast",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const block=edge.slice(edge.indexOf(" if(historicalSellAudit||sellReadinessAudit){"),
  edge.indexOf(" // User-scoped PostgREST",edge.indexOf(" if(historicalSellAudit||sellReadinessAudit){")));
 assert.match(edge,/const historicalSellAudit=body\?\.action==="audit_historical_sells"/);
 assert.match(block,/user_id:"eq\."\+user\.id/);
 assert.match(block,/provider:"eq\.pumpdev",side:"eq\.SELL"/);
 assert.match(block,/method:"getTransaction"/);
 assert.match(block,/maxSupportedTransactionVersion:0/);
 assert.match(block,/auditHistoricalSellReceipt/);
 assert.match(block,/summarizeHistoricalSellSamples/);
 assert.doesNotMatch(block,/sendRawTransaction\s*\(|sendTransaction\s*\(|\.sign\s*\(|\/execute|Keypair/);
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(html,/id="historicalSellResult"/);
 assert.match(ui,/function renderHistoricalSellEvidence/);
 assert.match(ui,/target==="shadow"/);
 assert.match(ui,/action:"audit_historical_sells",research_only:true/);
 assert.match(ui,/NÃO são venda Jupiter V2/);
});


test("partial overlap must not prove an owner-wide token decrease",()=>{
 const tx=structuredClone(receipt);
 tx.transaction.message.accountKeys.push({pubkey:"NewAccount",signer:false});
 tx.meta.postTokenBalances.push({...tx.meta.postTokenBalances[0],accountIndex:2,
  uiTokenAmount:{amount:"700000"}});
 assert.equal(auditHistoricalSellReceipt(event,tx).token_decrease_proved,false);
});
test("duplicate and malformed balance rows fail closed",()=>{
 for(const mutation of [
  tx=>tx.meta.postTokenBalances.push({...tx.meta.postTokenBalances[0]}),
  tx=>tx.meta.postTokenBalances.push({...tx.meta.postTokenBalances[0],accountIndex:200}),
  tx=>tx.meta.preTokenBalances.push({...tx.meta.preTokenBalances[0],uiTokenAmount:{amount:"bad"}}),
  tx=>tx.meta.postTokenBalances[0].owner="UnknownOwner"
 ]){
  const tx=structuredClone(receipt);mutation(tx);
  assert.equal(auditHistoricalSellReceipt(event,tx).token_decrease_proved,false);
 }
});
test("complete matched accounts use net owner delta, not just debits",()=>{
 const tx=structuredClone(receipt);
 tx.transaction.message.accountKeys.push({pubkey:"SecondAccount",signer:false});
 tx.meta.preTokenBalances.push({...tx.meta.preTokenBalances[0],accountIndex:2,uiTokenAmount:{amount:"0"}});
 tx.meta.postTokenBalances.push({...tx.meta.postTokenBalances[0],accountIndex:2,uiTokenAmount:{amount:"700000"}});
 assert.equal(auditHistoricalSellReceipt(event,tx).token_decrease_proved,false);
});

test("RPC transport failures are distinct from a missing historical transaction",async()=>{
 for(const [fetcher,status] of [
  [async()=>({ok:false,status:429}),"HISTORICAL_RPC_RATE_LIMITED"],
  [async()=>({ok:false,status:503}),"HISTORICAL_RPC_HTTP_FAILURE"],
  [async()=>({ok:true,json:async()=>({error:{code:-1}})}),"HISTORICAL_RPC_ERROR"],
  [async()=>({ok:true,json:async()=>({result:null})}),"HISTORICAL_TRANSACTION_NOT_AVAILABLE"],
  [async()=>({ok:true,json:async()=>({})}),"HISTORICAL_RPC_RECEIPT_INVALID"],
  [async()=>{const e=new Error();e.name="TimeoutError";throw e;},"HISTORICAL_RPC_TIMEOUT"]
 ]){
  const x=await fetchHistoricalSellReceipt(event,{endpoint:"https://rpc.example",fetcher});
  assert.equal(x.status,status);assert.equal(x.successful_sell_observed,false);
  assert.equal(x.chain_fee_paid_lamports,null);
 }
});
