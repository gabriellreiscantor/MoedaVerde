import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {selectProspectiveWallets,strictCurvePrice,normalizeProspectiveTrade,
 prospectivePriceReport,PROSPECTIVE_WINDOW_MS,PROSPECTIVE_SIGNAL_CUTOFF_MS,
 PROSPECTIVE_TARGETS_MS,PROSPECTIVE_MAX_SIGNALS,PROSPECTIVE_MAX_EVENTS,
 PROSPECTIVE_MAX_TOKEN_STREAMS,eligibleProspectiveSignal,PROSPECTIVE_MAX_SEEN_SIGNATURES} from "../supabase/functions/pulse-prospective-tape/prospective-tape.mjs";
import {getQuoteReserveEvidence} from "../supabase/functions/pulse-benchmark-feeds/quote-diagnostics.mjs";
const a="BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const b="haqqiUUXB5gp7gDbSjpEkw3phAjQb25r86uXJsZQgWq";
const c="C9nUBXomUT9HZksfdFtG23krkB4zftuqBj1boKHYkbmX";
const mint="BJGUX79HerhtoJk8dMXB4cCeCWniMx58oQfRqh8upump";
const WSOL="So11111111111111111111111111111111111111112";
const sample=(wallet,mint,side,sig,sol=300,ts=1000)=>{
 const raw={traderPublicKey:wallet,mint,txType:side.toLowerCase(),
  signature:sig,quoteMint:WSOL,quoteTokenDecimals:9,
  vSolInBondingCurve:sol*1e9,vQuoteInBondingCurve:sol*1e9,
  vTokensInBondingCurve:1000000000000,
  tokenAmount:20,solAmount:0.1};
 return normalizeProspectiveTrade(raw,ts);
};
const now=Date.parse("2026-10-11T01:00:00Z");
test("recurring wallets selected on server; BLOCKED, disabled and one-scan rejected",()=>{
 const inputs=[{address:c,scan_count:1,distinct_mints:1},
  {address:b,scan_count:2,distinct_mints:2},
  {address:a,scan_count:3,distinct_mints:5}];
 assert.deepEqual(selectProspectiveWallets(inputs,[]).map(x=>x.address),[a,b]);
 const res=selectProspectiveWallets(inputs,[{address:a,category:"BLOCKED",enabled:false}]);
 assert.deepEqual(res.map(x=>x.address),[b]);
 assert.ok(res.every(x=>x.category==="C"&&x.observation_only));
 assert.equal(selectProspectiveWallets(inputs,[{address:b,category:"C",enabled:false}]).length,1);
});
test("observed quotes accept only properly denominated consistent WSOL curve reserves",()=>{
 const ev=sample(a,mint,"BUY","tx1");
 const px=strictCurvePrice(ev.raw);
 assert.ok(px>0);
 assert.equal(getQuoteReserveEvidence({provider:"pumpdev",raw:ev.raw}).status,"VALID_RESERVES");
 for(const wrong of [
  {...ev.raw,quoteMint:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
  {...ev.raw,quoteTokenDecimals:6},{...ev.raw,vTokensInBondingCurve:0},
  {...ev.raw,vQuoteInBondingCurve:4},{...ev.raw,poolBaseReserves:10},
  {...ev.raw,source:"pumpswap"},null
 ])assert.equal(strictCurvePrice(wrong),null);
});
test("provider normalized output is an auditable event and excludes control messages",()=>{
 const ev=sample(a,mint,"BUY","tx1");
 assert.equal(ev.provider,"pumpdev");
 assert.equal(ev.wallet,a);assert.equal(ev.mint,mint);
 assert.equal(ev.side,"BUY");assert.equal(ev.receivedTsMs,1000);
 assert.equal(normalizeProspectiveTrade({type:"error"},now),null);
 assert.equal(normalizeProspectiveTrade({...ev.raw,traderPublicKey:"bad"},now),null);
});
test("fixed 5,15,30 second targets require quote from DIFFERENT wallet and bounded lag",()=>{
 const sig={signature:"original",wallet:a,mint,at:now,price:300/1000,subscription_requested:true};
 const own=sample(a,mint,"SELL","self",350,now+7000);
 const other5=sample(b,mint,"BUY","other5",330,now+6000);
 const tooEarly15=sample(b,mint,"SELL","early",335,now+13000);
 const other30=sample(b,mint,"SELL","other30",300,now+34000);
 const r=prospectivePriceReport([sig],[own,other5,tooEarly15,other30],{
  startedAt:now,closedAt:now+70000,connected:true,subscribed:true});
 assert.equal(r.status,"PROSPECTIVE_SPARSE_TAPE_RESEARCH");
 assert.equal(r.observed_markouts,2);
 assert.deepEqual(r.followups[0].followups.map(x=>x.status),
 ["OBSERVED_OTHER_WALLET_TRADE","NO_INDEPENDENT_TRADE_QUOTE","OBSERVED_OTHER_WALLET_TRADE"]);
 assert.equal(r.followups[0].followups[0].observed_delay_ms,6000);
 assert.equal(r.followups[0].followups[0].markout_pct,10);
 assert.equal(r.followups[0].followups[1].markout_pct,null);
 assert.equal(r.followups[0].followups[2].markout_pct,0);
 assert.equal(r.no_real_trades,true);
 assert.equal(r.proof_of_edge,false);
});
test("gap censoring leaves null markouts, not losses or zero",()=>{
 const sig={signature:"original",wallet:a,mint,at:now+50000,price:0.3,subscription_requested:true};
 const r=prospectivePriceReport([sig],[],{startedAt:now,closedAt:now+70000,connected:true,subscribed:true});
 assert.equal(r.signals,1);
 assert.equal(r.followups[0].followups[2].status,"WINDOW_CENSORED_BEFORE_TARGET");
 assert.equal(r.followups[0].followups[2].markout_pct,null);
 assert.equal(r.proof_of_edge,false);
 assert.equal(r.no_real_trades,true);
 assert.equal(r.model_costs_complete,false);
});
test("provider gaps and cap are marked INCOMPLETE, never complete coverage",()=>{
 const sig={signature:"original",wallet:a,mint,at:now,price:.3,subscription_requested:true};
 for(const x of [{connected:false,subscribed:false},{connected:true,subscribed:true,errors:["WEBSOCKET_ERROR"]},{connected:true,subscribed:true,truncated:true}]){
  assert.equal(prospectivePriceReport([sig],[],{startedAt:now,closedAt:now+70000,...x}).status,
    "INCOMPLETE_PROSPECTIVE_COLLECTION");
 }
 assert.equal(PROSPECTIVE_WINDOW_MS,70000);
 assert.equal(PROSPECTIVE_SIGNAL_CUTOFF_MS,30000);
 assert.deepEqual(PROSPECTIVE_TARGETS_MS,[5000,15000,30000]);
 assert.equal(PROSPECTIVE_MAX_TOKEN_STREAMS,2);
 assert.equal(PROSPECTIVE_MAX_SIGNALS,2);
 assert.equal(PROSPECTIVE_MAX_EVENTS,24);
 assert.equal(PROSPECTIVE_MAX_SEEN_SIGNATURES,15000);
});
test("Edge function authenticated server-side selection, frozen window, persistence and no trading",()=>{
 const src=readFileSync(new URL("../supabase/functions/pulse-prospective-tape/index.ts",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(src,/fetch\(url\+"\/auth\/v1\/user"/);
 assert.match(src,/selectProspectiveWallets\(catalog,registry\)/);
 assert.match(src,/method:"subscribeAccountTrade"/);
 assert.match(src,/method:"subscribeTokenTrade"/);
 assert.match(src,/persistCapturedEvents\(/);
 assert.match(src,/PROSPECTIVE_EVENTS_NOT_DURABLE/);
 assert.match(src,/PROSPECTIVE_OTHER_WALLET_TAPE/);
 assert.doesNotMatch(src,/signTransaction|sendTransaction|pulse_shadow_trades|pulse_wallets\?on_conflict/);
 assert.match(html,/<button id="prospectiveTapeBtn"[^>]*>SCANNER 2 · MONITORAR PREÇOS · 70S<\/button>/);
 assert.match(js,/el\("prospectiveTapeBtn"\)\.onclick=observeProspectiveTape/);
 assert.match(js,/body:\{mode:"PROSPECTIVE_OTHER_WALLET_TAPE"\}/);
 assert.match(js,/function renderProspectiveTape\(\)/);
 assert.match(js,/\.contains\("provider_status",\{probe_mode:"PROSPECTIVE_OTHER_WALLET_TAPE"\}\)/);
});

test("fair selection reserves one signal for each recurring wallet even if one sends hundreds",()=>{
 const selected=selectProspectiveWallets([{address:a,scan_count:3,distinct_mints:5},
   {address:b,scan_count:2,distinct_mints:2}],[]);
 let signals=[],clock=now;
 for(let i=0;i<200;i++){
  const ev=sample(a,mint,"BUY","a"+i,300,clock+i);
  if(eligibleProspectiveSignal({event:ev,selectedWallets:selected,signals,now:clock+i,startedAt:now}))
   signals.push({wallet:a});
 }
 assert.deepEqual(signals,[{wallet:a}]);
 const other=sample(b,mint,"BUY","b1",300,now+29000);
 assert.equal(eligibleProspectiveSignal({event:other,selectedWallets:selected,signals,
  now:now+29000,startedAt:now}),true);
 signals.push({wallet:b});
 assert.equal(eligibleProspectiveSignal({event:sample(a,mint,"BUY","late",300,now+29001),
  selectedWallets:selected,signals,now:now+29001,startedAt:now}),false);
 assert.equal(eligibleProspectiveSignal({event:other,selectedWallets:selected,signals:[],
  now:now+30001,startedAt:now}),false);
});
test("incomplete 65s windows are explicitly not fully sampled; 70s is accepted",()=>{
 const x={startedAt:now,closedAt:now+65043,connected:true,subscribed:true,
 seenTradeMessages:800,ignoredTradeMessages:790,
 seenByWallet:[{address:a,buys_seen:230,sells_seen:210,invalid_buy_quotes:4},
  {address:b,buys_seen:8,sells_seen:6,invalid_buy_quotes:1}]};
 const incomplete=prospectivePriceReport([],[],x);
 assert.equal(incomplete.status,"INCOMPLETE_PROSPECTIVE_COLLECTION");
 assert.equal(incomplete.full_window_elapsed,false);
 assert.equal(incomplete.source_trade_messages_seen,800);
 assert.equal(incomplete.intentionally_unsampled_trade_messages,790);
 assert.equal(incomplete.seen_by_wallet.length,2);
 const full=prospectivePriceReport([],[],{...x,closedAt:now+70000});
 assert.equal(full.status,"PROSPECTIVE_SPARSE_TAPE_RESEARCH");
 assert.equal(full.full_window_elapsed,true);
 assert.equal(full.proof_of_edge,false);
});
test("fixed 30-second target needs its ENTIRE 10s quote search horizon",()=>{
 const sig={signature:"s1",wallet:a,mint,at:now+30000,price:0.3,subscription_requested:true};
 const r=prospectivePriceReport([sig],[],{startedAt:now,closedAt:now+65000,
 connected:true,subscribed:true});
 assert.equal(r.followups[0].followups[2].status,"WINDOW_CENSORED_BEFORE_TARGET");
 assert.equal(r.followups[0].followups[2].markout_pct,null);
});
test("optional UI cannot trade, and only selected observations are persisted",()=>{
 const src=readFileSync(new URL("../supabase/functions/pulse-prospective-tape/index.ts",import.meta.url),"utf8");
 assert.match(src,/const observedByWallet=new Map/);
 assert.match(src,/eligibleProspectiveSignal\(\{/);
 assert.match(src,/const observedTargets=new Set/);
 assert.match(src,/sourceTradeMessagesSeen/);
 assert.match(src,/ignoredTradeMessages/);
 assert.doesNotMatch(src,/resolveFinish\(\);return;\s*\}\s*tapeEvents\.push\(event\)/);
 assert.match(src,/tapeEvents\.push\(event\)/);
 assert.match(src,/duplicate_trade_messages:duplicateMessages/);
});
