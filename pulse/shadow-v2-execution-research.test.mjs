import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {WSOL} from "../supabase/functions/pulse-independent-quote/quote-guard.mjs";
import {parseMintAccount,displayRawToken,SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM}
 from "../supabase/functions/pulse-independent-quote/v2-mint-research.mjs";
import {evaluateV2Roundtrip,validateV2Price,makeV2QuoteUrl,classifyV2HttpFailure}
 from "../supabase/functions/pulse-independent-quote/jupiter-v2-research.mjs";
import {buildV2CostResearch,auditV2ExecutionReadiness}
 from "../supabase/functions/pulse-independent-quote/v2-cost-research.mjs";
const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
const make=(inputMint,outputMint,inAmount,outAmount,minimum)=>({
 inputMint,outputMint,inAmount,outAmount,otherAmountThreshold:minimum,
 router:"metis",swapMode:"ExactIn",slippageBps:100,feeBps:10,
 feeMint:outputMint,transaction:null,platformFee:{feeBps:10,amount:"20"}});
test("mint parser verifies decimals without assuming every token uses 6",()=>{
 const a=parseMintAccount({owner:SPL_TOKEN_PROGRAM,
  data:{parsed:{type:"mint",info:{decimals:9}}}});
 assert.equal(a.status,"LEGACY_MINT_VERIFIED");
 assert.equal(a.decimals,9);
 assert.equal(displayRawToken("1234500000",9),"1.234500000");
 assert.equal(displayRawToken("10000",0),"10000");
 assert.equal(displayRawToken("1000",null),null);
 assert.equal(parseMintAccount({owner:"unsupported"}).decimals_verified,false);
});
test("Token-2022 transfer-fee extension cannot be assumed away",()=>{
 const x=parseMintAccount({owner:TOKEN_2022_PROGRAM,
  data:{parsed:{type:"mint",info:{decimals:6,extensions:[{extension:"transferFeeConfig"}]}}}});
 assert.equal(x.transfer_fee_verified,false);
 assert.equal(x.transfer_fee_status,"TOKEN_2022_TRANSFER_FEE_CONFIG_PRESENT_REQUIRES_EPOCH_CHECK");
});
test("third quote probes SELL for min BUY output separately",()=>{
 const now=new Date().toISOString();
 const buy=make(WSOL,mint,"10000000","200000000","198000000");
 const sell=make(mint,WSOL,"200000000","9727198","9630000");
 const sellMin=make(mint,WSOL,"198000000","9610000","9500000");
 const q=evaluateV2Roundtrip({mint,stakeSol:0.01,buy,sell,sellAtMinBuy:sellMin,
  buyAt:now,sellAt:now,sellMinBuyAt:now,sourceBuyReceivedAt:now});
 assert.equal(q.status,"V2_TWO_INDICATIVE_QUOTES");
 assert.equal(q.min_buy_sell_status,"THIRD_INDICATIVE_EXIT_VALIDATED");
 assert.equal(q.min_buy_sell_sol_raw,"9610000");
 assert.equal(q.buy_platform_fee_bps,10);
 const c=buildV2CostResearch(q,{mintProfile:{token_program:"SPL_TOKEN",decimals_verified:true,decimals:6},
  rentLamports:"2039280"});
 assert.equal(c.min_buy_sell_diff_sol,"-0.000390000");
 assert.equal(c.external_costs.ata_creation_rent.legacy_token_account_165b_rent_lamports,"2039280");
 assert.equal(c.external_costs.priority_fee.status,"MISSING");
 const ready=auditV2ExecutionReadiness(q,{token_program:"SPL_TOKEN",decimals_verified:true},1);
 assert.equal(ready.study_coverage,"THREE_QUOTES_AND_MINT_VERIFIED");
 assert.equal(ready.approvedForTrading,false);
 assert.equal(ready.executable,false);
});
test("no-route, invalid slippage, broken min sell and stale quote fail closed",()=>{
 const now=new Date().toISOString();
 const buy=make(WSOL,mint,"10000000","200000000","198000000"),
  sell=make(mint,WSOL,"200000000","9727198","9630000");
 assert.equal(validateV2Price({...buy,slippageBps:900},{
  inputMint:WSOL,outputMint:mint,amount:"10000000"}).status,"V2_SLIPPAGE_ABOVE_RESEARCH_LIMIT");
 assert.equal(validateV2Price({...buy,transaction:"SIGNED"},{
  inputMint:WSOL,outputMint:mint,amount:"10000000"}).status,"V2_QUOTE_ONLY_CONTRACT_VIOLATION");
 const q=evaluateV2Roundtrip({mint,stakeSol:0.01,buy,sell,buyAt:now,sellAt:now,
  sourceBuyReceivedAt:now});
 assert.equal(q.min_buy_sell_status,"NOT_REQUESTED");
 assert.equal(auditV2ExecutionReadiness(q,{decimals_verified:true},8000)
  .blockers.includes("QUOTE_TTL_EXPIRED"),true);
 assert.equal(auditV2ExecutionReadiness(q,{decimals_verified:false},1)
  .blockers.includes("TOKEN_DECIMALS_UNKNOWN"),true);
 assert.equal(auditV2ExecutionReadiness(q,{decimals_verified:true},1)
  .blockers.includes("MINIMUM_BUY_EXIT_NOT_QUOTED"),true);
 assert.equal(makeV2QuoteUrl(WSOL,mint,"10000000").includes("taker="),false);
 assert.equal(buildV2CostResearch({status:"NO_ROUTE"}).status,"BLOCKED");
});
test("UI and backend remain read-only JWT-scoped and display missing cost gates",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(edge,/auth\/v1\/user/);
 assert.match(edge,/V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE/);
 assert.match(edge,/readV2MintProfile\(mint\)/);
 assert.match(html,/id="jupiterV2CostResult"/);
 assert.match(ui,/function renderJupiterV2CostStudy/);
 assert.doesNotMatch(edge,/sendRawTransaction\s*\(|signTransaction\s*\(|sendTransaction\s*\(/);
});

test("Jupiter upstream failures preserve distinct safe reason codes",()=>{
 assert.equal(classifyV2HttpFailure(401),"V2_PROVIDER_AUTH_DENIED");
 assert.equal(classifyV2HttpFailure(403),"V2_PROVIDER_AUTH_DENIED");
 assert.equal(classifyV2HttpFailure(429),"V2_PROVIDER_RATE_LIMITED");
 assert.equal(classifyV2HttpFailure(404),"V2_ROUTE_OR_INPUT_REJECTED");
 assert.equal(classifyV2HttpFailure(500),"V2_PROVIDER_SERVER_ERROR");
 assert.equal(classifyV2HttpFailure(418),"V2_HTTP_FAILURE");
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/V2_PROVIDER_TIMEOUT/);
 assert.match(edge,/quote_latency_ms:/);
 assert.match(edge,/min_buy_sell_status=minSell.status/);
});

test("Jupiter minimum identical to expected output is not a third route",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/const minSell=minimumSame\?/);
 assert.match(edge,/ok:false,status:"V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE"/);
 assert.match(edge,/mint_rent_status:/);
 const q={status:"V2_TWO_INDICATIVE_QUOTES",min_buy_sell_status:"V2_MINIMUM_BUY_THRESHOLD_UNINFORMATIVE"};
 const gate=auditV2ExecutionReadiness(q,{token_program:"SPL_TOKEN",decimals_verified:true},1);
 assert.equal(gate.study_coverage,"PARTIAL");
 assert.ok(gate.blockers.includes("BUY_SLIPPAGE_THRESHOLD_UNINFORMATIVE"));
 assert.ok(gate.blockers.includes("MINIMUM_BUY_EXIT_NOT_QUOTED"));
 assert.equal(gate.executable,false);
});
test("official Token-2022 program id matches trusted venue code",()=>{
 const venue=readFileSync(new URL("../supabase/functions/pulse-independent-quote/venue-observation.mjs",import.meta.url),"utf8");
 assert.equal(TOKEN_2022_PROGRAM,"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
 assert.ok(venue.includes(TOKEN_2022_PROGRAM));
 const parsed=parseMintAccount({owner:TOKEN_2022_PROGRAM,
  data:{parsed:{type:"mint",info:{decimals:8,extensions:[]}}}});
 assert.equal(parsed.token_program,"TOKEN_2022");
 assert.equal(parsed.decimals_verified,true);
 assert.equal(parsed.extension_list_verified,true);
 assert.equal(parsed.transfer_fee_verified,true);
 assert.equal(parsed.transfer_fee_status,"TOKEN_2022_NO_TRANSFER_FEE_CONFIG_VERIFIED");
});
test("mint RPC failures remain visible as typed diagnostic, not zero fees",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(edge,/MINT_RPC_RATE_LIMITED/);
 assert.match(edge,/MINT_RPC_TIMEOUT/);
 assert.match(edge,/MINT_RPC_AUTH_DENIED/);
 assert.match(edge,/MINT_ACCOUNT_NOT_FOUND/);
 assert.match(ui,/MINT_STATUS_UNAVAILABLE/);
});

test("Token-2022 complete extension list without TransferFeeConfig rules out token transfer fee extension",()=>{
 const x=parseMintAccount({owner:TOKEN_2022_PROGRAM,
  data:{parsed:{type:"mint",info:{decimals:6,extensions:[
   {extension:"metadataPointer"},{extension:"tokenMetadata"}
  ]}}}});
 assert.equal(x.extension_list_verified,true);
 assert.equal(x.transfer_fee_verified,true);
 assert.equal(x.transfer_fee_config_present,false);
 assert.equal(x.transfer_fee_status,"TOKEN_2022_NO_TRANSFER_FEE_CONFIG_VERIFIED");
 const gate=auditV2ExecutionReadiness({
   status:"V2_TWO_INDICATIVE_QUOTES",min_buy_sell_status:"THIRD_INDICATIVE_EXIT_VALIDATED"
 },x,100);
 assert.equal(gate.blockers.includes("TOKEN_2022_TRANSFER_FEE_UNKNOWN"),false);
 assert.equal(gate.approvedForTrading,false);
});
test("Token-2022 omitted or malformed extension list stays UNVERIFIED",()=>{
 for(const info of [{decimals:6},{decimals:6,extensions:[{}]}]){
  const x=parseMintAccount({owner:TOKEN_2022_PROGRAM,data:{parsed:{type:"mint",info}}});
  assert.equal(x.transfer_fee_verified,false);
  assert.equal(x.extension_list_verified,false);
 }
 const x=parseMintAccount({owner:TOKEN_2022_PROGRAM,
  data:{parsed:{type:"mint",info:{decimals:6,extensions:[{extension:"transferFeeConfig"}]}}}});
 assert.equal(x.transfer_fee_verified,false);
 assert.equal(x.transfer_fee_config_present,true);
 assert.equal(x.transfer_fee_status,"TOKEN_2022_TRANSFER_FEE_CONFIG_PRESENT_REQUIRES_EPOCH_CHECK");
});

test("cost ledger never treats verified absent Token-2022 transfer fee as MISSING",()=>{
 const base={status:"V2_TWO_INDICATIVE_QUOTES",stake_sol:0.01,sell_sol_raw:"9727198",
  sell_min_sol_raw:"9630000",roundtrip_diff_lamports:"-272802"};
 const good=buildV2CostResearch(base,{mintProfile:{
  token_program:"TOKEN_2022",decimals_verified:true,transfer_fee_verified:true,
  transfer_fee_config_present:false}});
 assert.equal(good.external_costs.token2022_transfer_fee.status,
  "NO_TOKEN_2022_TRANSFER_FEE_EXTENSION_VERIFIED");
 assert.equal(good.external_costs.token2022_transfer_fee.additional_fee_subtracted,false);
 const present=buildV2CostResearch(base,{mintProfile:{
  token_program:"TOKEN_2022",decimals_verified:true,transfer_fee_verified:false,
  transfer_fee_config_present:true}});
 assert.equal(present.external_costs.token2022_transfer_fee.status,
  "TRANSFER_FEE_CONFIG_PRESENT_EPOCH_AND_ROUTE_UNVERIFIED");
 assert.equal(present.costsComplete,false);
});
