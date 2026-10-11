import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {researchCandidateWallets,observedWsolCurveRatio,auditWalletFollowthroughRows,
 fetchWalletFollowthrough,FOLLOWTHROUGH_PAGE_SIZE,FOLLOWTHROUGH_MAX_ROWS,
 FOLLOWTHROUGH_MIN_DELAY_MS,FOLLOWTHROUGH_MAX_DELAY_MS} from "../supabase/functions/pulse-shadow-report/wallet-followthrough.mjs";
const W="BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const H="haqqiUUXB5gp7gDbSjpEkw3phAjQb25r86uXJsZQgWq";
const mint="GExxQvZADDe6bbWKcT8i8Q3pALFJK7YAB2TLsrPcpump";
const WSOL="So11111111111111111111111111111111111111112";
const raw=(sol=100,token=1000)=>({quoteMint:WSOL,quoteTokenDecimals:9,
 vSolInBondingCurve:sol,vQuoteInBondingCurve:sol,vTokensInBondingCurve:token});
const event=(wallet,signature,side,seconds,curve=raw(),tokenMint=mint)=>({
 provider:"pumpdev",signature,wallet,mint:tokenMint,side,
 received_ts:new Date(Date.parse("2026-10-10T23:40:00Z")+seconds*1000).toISOString(),
 raw_metadata:curve});
const catalog=[{address:W,scan_count:3,distinct_mints:5},
 {address:H,scan_count:2,distinct_mints:2},{address:"1".repeat(35),scan_count:1,distinct_mints:1}];
test("only validated recurring wallets are studied; blocked wallet cannot be research candidate",()=>{
 assert.deepEqual(researchCandidateWallets(catalog,[]).map(x=>x.address),[W,H]);
 assert.deepEqual(researchCandidateWallets(catalog,[{address:W,category:"BLOCKED"}]).map(x=>x.address),[H]);
});
test("strict WSOL virtual reserves reject USDC, PumpSwap, mismatched aliases and zero",()=>{
 const x=event(W,"sig1","BUY",0);
 assert.equal(observedWsolCurveRatio(x),0.1);
 for(const bad of [
  {...raw(),quoteMint:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
  {...raw(),quoteTokenDecimals:6},
  {...raw(),vQuoteInBondingCurve:101},
  {...raw(),poolBaseReserves:100},
  {...raw(),vTokensInBondingCurve:0},
  {...raw(),source:"pumpswap"}
 ])assert.equal(observedWsolCurveRatio({...x,raw_metadata:bad}),null);
 assert.equal(observedWsolCurveRatio({...x,provider:"pumpportal"}),null);
});
test("same-wallet next quote 5-60s markout reports directional ratio, never profit",()=>{
 const rows=[
 event(W,"buy1","BUY",0,raw(100,1000)),
 event(W,"early","BUY",2,raw(102,1000)),
 event(W,"follow","SELL",10,raw(110,1000)),
 event(W,"too_late","SELL",70,raw(130,1000))
 ];
 const r=auditWalletFollowthroughRows(rows,W);
 assert.equal(r.status,"SAME_WALLET_QUOTE_MARKOUT_SAMPLE");
 assert.equal(r.buy_events,2);
 assert.equal(r.valid_buy_quotes,2);
 assert.equal(r.paired_quotes,2);
 assert.equal(r.markout_p50_pct,8.922); // mean of 10% and 7.843% valid paired quote markouts.
 assert.equal(r.paired_mints,1);
 assert.equal(r.complete_market_tape,false);
 assert.equal(r.net_pnl_sol,null);
 assert.equal(r.proof_of_edge,false);
 assert.equal(r.entry_fill_verified,false);
});
test("no follow-up remains missing, never zero return; no feed explicitly distinguished",()=>{
 const a=auditWalletFollowthroughRows([event(W,"buy1","BUY",0)],W);
 assert.equal(a.paired_quotes,0);
 assert.equal(a.markout_p50_pct,null);
 assert.equal(a.unpaired_valid_buys,1);
 assert.equal(auditWalletFollowthroughRows([],H).status,"NO_PERSISTED_WALLET_FEED");
});
test("malformed row rejects entire sample rather than treating as a losing observation",()=>{
 const out=auditWalletFollowthroughRows([event(W,"buy1","BUY",0),event(H,"foreign","BUY",6)],W);
 assert.equal(out.status,"INVALID_PERSISTED_FEED_ROW");
 assert.equal(out.paired_quotes,null);
});
test("authorized source query and missing wallet history are represented honestly",async()=>{
 const calls=[];
 const r=await fetchWalletFollowthrough({url:"https://example.supabase.co",access:{headers:{Authorization:"Bearer user"}},
  userId:"test-user",candidates:catalog,request:async(url)=>{
   const parsed=new URL(url);calls.push(parsed);
   return {ok:true,json:async()=>parsed.searchParams.get("wallet")==="eq."+W?
    [event(W,"buy1","BUY",0),event(W,"future","SELL",10,raw(120,1000))]:[]};
  }});
 assert.equal(r.status,"RESEARCH_NOT_PROFIT_PROOF");
 assert.equal(r.wallets[0].markout_p50_pct,20);
 assert.equal(r.wallets[1].status,"NO_PERSISTED_WALLET_FEED");
 assert.equal(r.proof_of_edge,false);
 assert.equal(r.automatic_B_promotion,false);
 assert.equal(r.trade_execution_enabled,false);
 assert.ok(calls.every(x=>x.searchParams.get("user_id")==="eq.test-user"));
 assert.ok(calls.every(x=>x.searchParams.get("provider")==="eq.pumpdev"));
 assert.equal(FOLLOWTHROUGH_PAGE_SIZE,1000);
 assert.equal(FOLLOWTHROUGH_MAX_ROWS,4000);
 assert.equal(FOLLOWTHROUGH_MIN_DELAY_MS,5000);
 assert.equal(FOLLOWTHROUGH_MAX_DELAY_MS,60000);
});
test("an exceeded per-wallet row limit fails closed without announcing market returns",async()=>{
 let calls=0;
 const result=await fetchWalletFollowthrough({url:"https://example.supabase.co",access:{headers:{}},
 userId:"u",candidates:[catalog[0]],request:async(url)=>{
  const parsed=new URL(url);calls++;
  return {ok:true,json:async()=>Array.from({length:Number(parsed.searchParams.get("limit"))},
   (_,i)=>event(W,"sig"+calls+"_"+i,"BUY",calls*1000+i))};
 }});
 assert.equal(result.status,"PARTIAL_RESEARCH_UNAVAILABLE");
 assert.equal(result.wallets[0].status,"EVENT_ROW_CAP_REACHED");
 assert.equal(result.wallets[0].markout_p50_pct,null);
});
test("repository uses optional authenticated read-only route and exact Scanner button text",()=>{
 const report=readFileSync(new URL("../supabase/functions/pulse-shadow-report/index.ts",import.meta.url),"utf8");
 const dashboard=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(report,/walletResearchRequested=body.include_wallet_research===true/);
 assert.match(report,/fetchWalletFollowthrough\(\{/);
 assert.match(report,/wallet_followthrough:walletFollowthrough/);
 assert.match(report,/const who=await fetch\(url\+"\/auth\/v1\/user"/);
 assert.match(html,/id="walletFollowthroughBtn"[^>]*>AUDITAR PREÇOS PÓS-BUY<\/button>/);
 assert.match(dashboard,/el\("walletFollowthroughBtn"\)\.onclick=function\(\)\{loadShadowReport\(\{includeWalletResearch:true\}\);\}/);
 assert.match(dashboard,/function renderWalletFollowthrough\(\)/);
 assert.doesNotMatch(report,/sendTransaction\(/);
 assert.doesNotMatch(report,/signTransaction\(/);
});
