import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {makeV2TxPreviewUrl,classifyV2PreparedOrder,classifyV2OrderBuildError,evaluateV2TransactionResearch}
 from "../supabase/functions/pulse-independent-quote/v2-tx-preview.mjs";
const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
const monitored="6AxW1qxTdgqMuBV9nksLZYbLZZNv4YRogrvZjPPDNt9v";
const ownResearch="AvXKGDjiqpyoF5QTwNRLGGDvYEBWikScnVee21cS25fQ";
const amount="10000000";
test("Jupiter V2 tx preview URL requires separate public research taker",()=>{
 const url=makeV2TxPreviewUrl({mint,amount,researchTaker:ownResearch,observedWallet:monitored});
 assert.ok(url);
 assert.match(url,/swap\/v2\/order\?/);
 assert.ok(url.includes("taker="));
 assert.ok(!url.includes("payer="));
 assert.ok(!url.includes("execute"));
 assert.equal(makeV2TxPreviewUrl({mint,amount,researchTaker:monitored,observedWallet:monitored}),null);
 assert.equal(makeV2TxPreviewUrl({mint,amount:"0",researchTaker:ownResearch,observedWallet:monitored}),null);
});
const order={inputMint:"So11111111111111111111111111111111111111112",
 outputMint:mint,inAmount:amount,outAmount:"35000000000",
 router:"metis",feeBps:10,platformFee:{feeBps:10},feeMint:mint,
 gasless:false,transactionVersion:0,transaction:"A".repeat(180),requestId:"SECRET_ID"};
test("assembled order labels only verified metadata, never transaction or requestId",()=>{
 const x=classifyV2PreparedOrder(order,{mint,amount});
 assert.equal(x.status,"ASSEMBLED_ORDER_PENDING_INSPECTION");
 assert.equal(x.router,"metis");
 assert.equal(x.assembled,true);
 assert.equal(x.transaction_bytes_disclosed,false);
 assert.equal(JSON.stringify(x).includes("SECRET_ID"),false);
 assert.equal(JSON.stringify(x).includes("AAAAAAAAAAAA"),false);
});
test("empty/failed transaction is never executable even when quote exists",()=>{
 for(const scenario of [
  {...order,transaction:""}, {...order,transaction:null},
  {...order,errorCode:1,transaction:""},{...order,outputMint:"WRONG"},
  {...order,transactionVersion:1},{...order,transaction:"not_base64"}]){
  const x=classifyV2PreparedOrder(scenario,{mint,amount});
  assert.equal(x.assembled,false);
  assert.equal(x.approvedForTrading,false);
 }
});
test("read-only Solana RPC fee and simulation are not proof of a live fill",()=>{
 const summary=classifyV2PreparedOrder(order,{mint,amount});
 const result=evaluateV2TransactionResearch({orderStatus:summary,
  txInfo:{version:0,requiredSignatures:1,compiledInstructions:5,
   lookupTableCount:1,messageSizeBytes:350},
  feeRpc:{result:{value:15000}},
  simulationRpc:{result:{value:{err:null,unitsConsumed:221000,
   logs:["private details must not escape"]}}}});
 assert.equal(result.status,"UNSIGNED_TRANSACTION_RESEARCH_ONLY");
 assert.equal(result.rpc_fee_for_message.lamports,"15000");
 assert.equal(result.rpc_simulation.compute_units_consumed,221000);
 assert.equal(result.rpc_simulation.status,"SIMULATED_WITHOUT_RPC_ERROR");
 assert.equal(result.executable,false);
 assert.equal(result.signed,false);
 assert.equal(result.fillVerified,false);
 assert.equal(result.approvedForTrading,false);
 assert.equal(JSON.stringify(result).includes("private details"),false);
});
test("simulation error, absent RPC, oversized message fail safely",()=>{
 const summary=classifyV2PreparedOrder(order,{mint,amount});
 const info={version:0,requiredSignatures:1,compiledInstructions:5,
   lookupTableCount:0,messageSizeBytes:300};
 const bad=evaluateV2TransactionResearch({orderStatus:summary,txInfo:info,
  simulationRpc:{result:{value:{err:{InstructionError:[1,"Custom"]},unitsConsumed:42000}}}});
 assert.equal(bad.rpc_simulation.status,"SIMULATED_WITH_RPC_ERROR");
 assert.equal(bad.rpc_fee_for_message.status,"NOT_AVAILABLE");
 assert.equal(bad.executable,false);
 const overflow=evaluateV2TransactionResearch({orderStatus:summary,
  txInfo:{...info,messageSizeBytes:9999}});
 assert.equal(overflow.status,"TRANSACTION_PREVIEW_NOT_VALIDATED");
});
test("preview handler uses authenticated RLS provenance, zero signing and zero broadcast",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const fn=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 assert.match(edge,/needsWalletProof=buyOnly\|\|sellResearch\|\|venueProbe\|\|quoteV2Research\|\|txV2Research/);
 assert.match(fn,/research_only!==true/);
 assert.match(fn,/PublicKey.isOnCurve/);
 assert.match(fn,/getFeeForMessage/);
 assert.match(fn,/simulateTransaction/);
 assert.match(fn,/sigVerify:false/);
 assert.match(fn,/replaceRecentBlockhash:true/);
 assert.doesNotMatch(fn,/sendRawTransaction\s*\(|sendTransaction\s*\(|signTransaction\s*\(|\.sign\s*\(|fetch\(\s*["\x60][^"\x60]*\/execute/);
 assert.ok(!edge.includes("Keypair.generate"));
});

test("manual preview UI uses separate public taker; old quote remains taker-free",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const dashboard=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const ordinary=readFileSync(new URL("../supabase/functions/pulse-independent-quote/jupiter-v2-research.mjs",import.meta.url),"utf8");
 assert.match(html,/id="jupiterV2TxTaker"/);
 assert.match(html,/id="jupiterV2TxPreviewBtn"/);
 assert.match(html,/id="jupiterV2TxResult"/);
 assert.match(dashboard,/action:"preview_jupiter_v2_transaction"/);
 assert.match(dashboard,/research_taker:publicTaker,research_only:true/);
 assert.match(dashboard,/function renderJupiterV2TxPreview/);
 assert.match(dashboard,/async function loadJupiterV2TxPreview/);
 assert.match(dashboard,/\.onclick=loadJupiterV2TxPreview/);
 assert.match(dashboard,/String\(sim\.status/);
 const oldUrl=ordinary.slice(ordinary.indexOf("export function makeV2QuoteUrl("),
  ordinary.indexOf("export function validateV2Price("));
 assert.ok(oldUrl.includes('new URLSearchParams({inputMint,outputMint,amount})'));
 assert.ok(!oldUrl.includes('taker:'));
});

test("preview UI never asks for seed/private key and does not approve live swaps",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const block=html.slice(html.indexOf('id="jupiterV2TxTaker"'),
  html.indexOf('id="jupiterV2TxResult"'));
 assert.ok(block.includes('type="text"'));
 assert.ok(!block.includes('type="password"'));
 const fn=js.slice(js.indexOf("async function loadJupiterV2TxPreview()"),
  js.indexOf("function renderVenue()"));
 assert.match(fn,/state\.session\?\.user\?\.id/);
 assert.match(fn,/sb\.functions\.invoke/);
 assert.match(fn,/research_only:true/);
 assert.doesNotMatch(fn,/sendTransaction\s*\(|signTransaction\s*\(|connect\s*\(/);
});

test("official Jupiter Swap V2 /order errorCode is scoped by router",()=>{
 const matrix=[
  ["metis",1,"ORDER_INSUFFICIENT_INPUT_FUNDS"],
  ["dflow",1,"ORDER_INSUFFICIENT_INPUT_FUNDS"],
  ["okx",2,"ORDER_INSUFFICIENT_SOL_FOR_GAS"],
  ["metis",3,"ORDER_BELOW_GASLESS_MINIMUM"],
  ["jupiterz",1,"ORDER_JUPITERZ_INSUFFICIENT_FUNDS"],
  ["jupiterz",2,"ORDER_JUPITERZ_TOKEN_ACCOUNT_MISSING"],
  ["jupiterz",3,"ORDER_JUPITERZ_TRANSACTION_BUILD_FAILED"],
 ];
 for(const [router,errorCode,status] of matrix){
  assert.equal(classifyV2OrderBuildError(router,errorCode),status);
  const x=classifyV2PreparedOrder({...order,router,
   errorCode,transaction:"",errorMessage:"UPSTREAM TEXT MUST NOT ESCAPE",
   requestId:"DO_NOT_LEAK"}, {mint,amount});
  assert.equal(x.status,status);
  assert.equal(x.assembled,false);
  assert.equal(x.trade_executed,false);
  assert.equal(x.approvedForTrading,false);
  assert.equal(x.upstream_error_code,errorCode);
  assert.equal(JSON.stringify(x).includes("UPSTREAM TEXT"),false);
  assert.equal(JSON.stringify(x).includes("DO_NOT_LEAK"),false);
 }
 assert.equal(classifyV2OrderBuildError("jupiterz",77),"ORDER_ERROR_UNCLASSIFIED");
 assert.equal(classifyV2OrderBuildError("metis",77),"ORDER_ERROR_UNCLASSIFIED");
});
test("error codes with transaction bytes or unknown router never invent a cause",()=>{
 const x=classifyV2PreparedOrder({...order,errorCode:1,transaction:"A".repeat(180)},{mint,amount});
 assert.equal(x.status,"ORDER_NOT_ASSEMBLED");
 const y=classifyV2PreparedOrder({...order,router:"unknown",errorCode:1,transaction:""},{mint,amount});
 assert.equal(y.status,"ORDER_NOT_ASSEMBLED");
});
test("source safely logs only Jupiter preview build diagnostic; UI displays documented causes",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(edge,/PULSE_V2_TX_PREVIEW_BUILD/);
 assert.match(edge,/upstream_error_code:classified\.upstream_error_code/);
 assert.match(ui,/ORDER_INSUFFICIENT_INPUT_FUNDS/);
 assert.match(ui,/ORDER_JUPITERZ_TOKEN_ACCOUNT_MISSING/);
 assert.match(ui,/Não deposite dinheiro para este teste/);
});
