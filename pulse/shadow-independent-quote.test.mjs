import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assessQuoteReadiness,assessResearchQuoteAdmission,QUOTE_SOURCE_MAX_AGE_MS}
 from "../supabase/functions/pulse-independent-quote/quote-readiness.mjs";
import {WSOL,SLIPPAGE_BPS,validMint,verifyRoute,evaluatePair,evaluateBuyOnly} from "../supabase/functions/pulse-independent-quote/quote-guard.mjs";
const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
const make=(i,o,n,p,slot)=>({inputMint:i,outputMint:o,inAmount:n,outAmount:p,
 otherAmountThreshold:String(BigInt(p)*99n/100n),swapMode:"ExactIn",slippageBps:SLIPPAGE_BPS,contextSlot:slot,routePlan:[{swapInfo:{ammKey:"pool"}}]});
const buy=make(WSOL,mint,"10000000","200000000",1000),sell=make(mint,WSOL,"200000000","9500000",1001);
const sellMinBuy=make(mint,WSOL,"198000000","9300000",1002);
const common={mint,stakeSol:0.01,buy,sell,sellMinBuy,buyAt:"2026-10-12T19:00:00.000Z",sellAt:"2026-10-12T19:00:00.200Z",sellMinBuyAt:"2026-10-12T19:00:00.450Z"};
test("two independent directional quotes show an indicative roundtrip, never fill",()=>{
 const x=evaluatePair(common);
 assert.equal(x.status,"THREE_SEQUENTIAL_INDICATIVE_QUOTES");
 assert.equal(x.minimum_buy_requoted_difference_sol,"-0.000700000");
 assert.equal(x.minimum_buy_requoted_after_extra_cost_sol,"-0.000810000");
 assert.equal(x.minimum_buy_requoted_sell_min_sol,"0.009207000");
 assert.equal(x.two_leg_slippage_thresholds_difference_sol,"-0.000793000");
 assert.equal(x.stress_scenarios[0].two_leg_thresholds_after_cost_sol,"-0.000903000");
 assert.equal(x.stress_scenarios[1].two_leg_thresholds_after_cost_sol,"-0.001793000");
 assert.equal(x.stress_scenarios.length,3);
 assert.equal(x.roundtrip_difference_sol,"-0.000500000");
 assert.equal(x.estimated_after_extra_cost_sol,"-0.000610000");
 assert.equal(x.sell_min_sol,"0.009405000");
 assert.equal(x.fillVerified,false);
 assert.equal(x.approvedForTrading,false);
});
test("reject malformed, unscoped and missing route quotes, no invented PnL",()=>{
 assert.equal(verifyRoute({...buy,routePlan:[]},WSOL,mint,"10000000"),null);
 assert.equal(verifyRoute({...buy,otherAmountThreshold:"9999999999"},WSOL,mint,"10000000"),null);
 assert.equal(evaluatePair({...common,buy:{...buy,contextSlot:0}}).status,"BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sell:null}).status,"SELL_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sell:{...sell,contextSlot:5000}}).status,"QUOTE_TRIPLE_NOT_COMPARABLE");
 assert.equal(evaluatePair({...common,sellMinBuy:null}).status,"SELL_MIN_BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sellMinBuy:{...sellMinBuy,inAmount:"123"}}).status,"SELL_MIN_BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,buy:{...buy,slippageBps:500}}).status,"BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sellMinBuyAt:"2026-10-12T19:00:15Z"}).status,"QUOTE_TRIPLE_NOT_COMPARABLE");
 assert.equal(evaluatePair({...common,stakeSol:5}).status,"INVALID_REQUEST");
 assert.equal(validMint(mint),true);
 assert.equal(validMint(WSOL),false);
});
test("backend uses validated JWT/RLS and provider key only in secret env; no trades",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/auth\/v1\/user/);
 assert.match(edge,/user_id:"eq\."\+user\.id/);
 assert.match(edge,/JUPITER_API_KEY/);
 assert.match(edge,/api\.jup\.ag\/swap\/v1\/quote/);
 assert.match(edge,/sellMinBuy=await quote/);
 assert.doesNotMatch(edge,/signTransaction\(|sendTransaction\(|sendRawTransaction\(|swap-instructions/);
});

test("positive route signal remains indicative even after three independent quotes",()=>{
 const x=evaluatePair({...common,sell:{...sell,outAmount:"10900000",otherAmountThreshold:"10791000"}});
 assert.equal(x.status,"THREE_SEQUENTIAL_INDICATIVE_QUOTES");
 assert.equal(x.stress_scenarios[0].normal_still_positive,true);
 assert.equal(x.approvedForTrading,false);
 assert.equal(x.estimate_is_not_executable_fill,true);
});
test("timestamps out of order and stale third quote fail closed",()=>{
 assert.equal(evaluatePair({...common,sellAt:"2026-10-12T19:00:00.800Z"}).status,"QUOTE_TRIPLE_NOT_COMPARABLE");
 assert.equal(evaluatePair({...common,sellMinBuyAt:"2026-10-12T19:00:08.000Z"}).status,"QUOTE_TRIPLE_NOT_COMPARABLE");
});

test("source freshness is a separate fail-closed requirement before ANY market quote",async()=>{
 const {assessQuoteReadiness,QUOTE_SOURCE_MAX_AGE_MS}=await import(
  "../supabase/functions/pulse-independent-quote/quote-readiness.mjs");
 const now=1791864000000;
 assert.equal(assessQuoteReadiness({lastReceivedAt:new Date(now-30000).toISOString(),nowMs:now,providerKeyConfigured:true}).status,"READY_TO_REQUEST_RESEARCH_QUOTES");
 assert.equal(assessQuoteReadiness({lastReceivedAt:new Date(now-QUOTE_SOURCE_MAX_AGE_MS-1).toISOString(),nowMs:now,providerKeyConfigured:true}).status,"SOURCE_TOO_OLD");
 assert.equal(assessQuoteReadiness({lastReceivedAt:new Date(now+3000).toISOString(),nowMs:now,providerKeyConfigured:true}).status,"SOURCE_CLOCK_AHEAD");
 assert.equal(assessQuoteReadiness({lastReceivedAt:null,nowMs:now,providerKeyConfigured:true}).status,"NO_VERIFIED_SOURCE_TIMESTAMP");
 assert.equal(assessQuoteReadiness({lastReceivedAt:new Date(now-1000).toISOString(),nowMs:now,providerKeyConfigured:false}).status,"QUOTE_PROVIDER_NOT_CONFIGURED");
 assert.equal(assessQuoteReadiness({lastReceivedAt:new Date(now-30000).toISOString(),nowMs:now,providerKeyConfigured:true}).approvedForTrading,false);
});
test("status checks JWT/RLS and quote rejects stale data before upstream calls",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8"),
   dashboard=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8"),
   html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(edge,/statusOnly=body\?\.action==="status"/);
 assert.match(edge,/user_id:"eq\."\+user\.id/);
 assert.match(edge,/assessResearchQuoteAdmission\(readiness\)/);
 assert.ok(edge.indexOf("assessResearchQuoteAdmission(readiness)")<edge.indexOf("const buy=await quote("));
 assert.match(edge,/action:"probe_provider"/);
 assert.match(edge,/verifyRoute\(probe.value,WSOL,USDC,"10000000"\)/);
 assert.match(dashboard,/loadIndependentRouteReadiness/);
 assert.match(html,/id="independentRouteStatusBtn"/);
 assert.doesNotMatch(edge,/sendTransaction\s*\(/);
});

test("old observed token can request NEW independent research quote, NEVER current copy signal",()=>{
 const now=Date.parse("2026-10-13T04:30:00Z");
 const recent=assessQuoteReadiness({lastReceivedAt:new Date(now-30000).toISOString(),nowMs:now,providerKeyConfigured:true});
 const stale=assessQuoteReadiness({lastReceivedAt:new Date(now-2*QUOTE_SOURCE_MAX_AGE_MS).toISOString(),nowMs:now,providerKeyConfigured:true});
 assert.equal(assessResearchQuoteAdmission(recent),"FRESH_SOURCE_RESEARCH_QUOTE_ALLOWED");
 assert.equal(assessResearchQuoteAdmission(stale),"HISTORICAL_SOURCE_RESEARCH_QUOTE_ALLOWED");
 assert.equal(stale.source_fresh,false);
 assert.equal(stale.approvedForTrading,false);
 assert.equal(assessResearchQuoteAdmission({...stale,provider_configured:false}),"QUOTE_PROVIDER_NOT_CONFIGURED");
 assert.equal(assessResearchQuoteAdmission({...stale,status:"SOURCE_CLOCK_AHEAD"}),"UNTRUSTED_SOURCE_TIMESTAMP");
 assert.equal(assessResearchQuoteAdmission(null),"QUOTE_PROVIDER_NOT_CONFIGURED");
});
test("probe is read-only, authenticated and disconnected from a trading instruction",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(edge,/providerProbe=body\?\.action==="probe_provider"/);
 assert.match(edge,/if\(providerProbe\)/);
 assert.ok(edge.indexOf('if(!check?.ok)')<edge.indexOf('if(providerProbe)'));
 assert.match(ui,/TESTAR CONEXÃO|probe_provider/);
 assert.doesNotMatch(edge,/sendRawTransaction|signTransaction|sendTransaction/);
});

test("provider health logs sanitized outcomes without secrets or route payload",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const fn=edge.slice(edge.indexOf("function logControlProbe("),edge.indexOf("async function readAccounts("));
 assert.match(fn,/PULSE_JUPITER_CONTROL_PROBE/);
 assert.match(fn,/safeStatus/);
 assert.match(edge,/logControlProbe\("KEY_NOT_CONFIGURED"\)/);
 assert.match(edge,/logControlProbe\(probeStatus,probe\.http_status\?\?null\)/);
 assert.doesNotMatch(fn,/console\.info\([^\n]*\bkey\b/);
 assert.doesNotMatch(fn,/Authorization|raw_quote|req\.headers|Deno\.env/);
 assert.match(edge,/approvedForTrading:false/);
});

test("big-player buy-only quote validates real directional route but is NEVER a fill",()=>{
 const r={...buy,priceImpactPct:"0.009"};
 const result=evaluateBuyOnly({mint,stakeSol:0.01,route:r,
  quotedAt:"2026-10-13T05:00:00Z",receivedEventAt:"2026-10-11T10:00:00Z",
  nowMs:Date.parse("2026-10-13T05:00:01Z")});
 assert.equal(result.status,"LIVE_INDICATIVE_BUY_ROUTE_ONLY");
 assert.equal(result.expected_token_raw,"200000000");
 assert.equal(result.min_token_raw,"198000000");
 assert.equal(result.historical_buy_only,true);
 assert.equal(result.price_impact_pct,0.009);
 assert.equal(result.costsComplete,false);
 assert.equal(result.approvedForTrading,false);
 assert.equal(result.trade_executed,false);
 assert.equal(result.actionable_signal,false);
});
test("buy-only invalid, delayed or future-event routes reject without profitability",()=>{
 const ctx={mint,stakeSol:0.01,route:buy,
  quotedAt:"2026-10-13T05:00:00Z",receivedEventAt:"2026-10-11T10:00:00Z",
  nowMs:Date.parse("2026-10-13T05:00:02Z")};
 assert.equal(evaluateBuyOnly({...ctx,route:{...buy,routePlan:[]}}).status,"BUY_ROUTE_UNVERIFIED");
 assert.equal(evaluateBuyOnly({...ctx,nowMs:ctx.nowMs+6000}).status,"BUY_QUOTE_STALE");
 assert.equal(evaluateBuyOnly({...ctx,receivedEventAt:"2026-10-14T00:00:00Z"}).status,"BUY_SOURCE_TIMESTAMP_UNTRUSTED");
 assert.equal(evaluateBuyOnly({...ctx,stakeSol:2}).status,"INVALID_BUY_REQUEST");
});
test("buy-only server checks RLS-matched event and ENABLED registered wallet before quote",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const dashboard=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(edge,/query.set\("wallet","eq\."\+wallet\)/);
 assert.match(edge,/query.set\("side","eq.BUY"\)/);
 assert.match(edge,/walletQ=new URLSearchParams/);
 assert.match(edge,/registry\[0\]\?\.enabled!==true/);
 assert.ok(edge.indexOf("verifiedRegistryCategory=registry[0].category")<edge.indexOf("const buy=await quote("));
 assert.match(dashboard,/loadObservedWalletBuys/);
 assert.match(dashboard,/action:"quote_buy"/);
 assert.match(html,/id="buyOnlyQuoteBtn"/);
 assert.doesNotMatch(edge,/signTransaction\(|sendTransaction\(/);
});

test("wallet-specific sell research demands a historical BUY and enabled registry before any route",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(edge,/sellResearch=body\?\.action==="quote_exit"/);
 assert.match(edge,/needsWalletProof=buyOnly\|\|sellResearch/);
 assert.match(edge,/if\(needsWalletProof\)\{query\.set\("wallet","eq\."\+wallet\);query\.set\("side","eq.BUY"\);\}/);
 assert.match(edge,/if\(needsWalletProof\)\{/);
 assert.ok(edge.indexOf('verifiedRegistryCategory=registry[0].category')<edge.indexOf('const buy=await quote(key,WSOL,mint,input)'));
 assert.ok(edge.indexOf('const sell=await quote(key,mint,WSOL,validatedBuy.out)')<edge.indexOf('const sellMinBuy=await quote(key,mint,WSOL,validatedBuy.min)'));
 assert.match(edge,/status:verified\?"VALID_INDICATIVE_EXIT_QUOTES":pair.status/);
 assert.match(edge,/PULSE_OBSERVED_EXIT_QUOTE/);
 assert.match(edge,/sellResearch=body\?\.action==="quote_exit"/); // action dispatch in backend
 assert.match(ui,/action:"quote_exit"/);
 assert.match(ui,/renderObservedExitQuote/);
 assert.match(html,/id="observedExitQuoteBtn"/);
 assert.doesNotMatch(edge,/sendTransaction\(|sendRawTransaction\(|signTransaction\(/);
});
test("sell-route proof rejects invalid floor, zero liquidity, noncomparable routes",()=>{
 const badFloor={...sellMinBuy,inAmount:buy.outAmount};
 assert.equal(evaluatePair({...common,sellMinBuy:badFloor}).status,"SELL_MIN_BUY_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sell:{...sell,routePlan:[]}}).status,"SELL_QUOTE_INVALID");
 assert.equal(evaluatePair({...common,sellMinBuy:{...sellMinBuy,contextSlot:4000}}).status,"QUOTE_TRIPLE_NOT_COMPARABLE");
 const pair=evaluatePair(common);
 assert.equal(pair.status,"THREE_SEQUENTIAL_INDICATIVE_QUOTES");
 assert.equal(pair.sellAfterRealBuy,false);
 assert.equal(pair.fillVerified,false);
 assert.equal(pair.costsComplete,false);
 assert.equal(pair.sell_min_sol,"0.009405000");
 assert.equal(pair.minimum_buy_requoted_sell_min_sol,"0.009207000");
});

test("Pump.fun and PumpSwap gross state checks are read-only and fail closed",async()=>{
 const v=await import("../supabase/functions/pulse-independent-quote/venue-observation.mjs");
 const c=new Uint8Array(49);c.set([23,183,248,55,96,216,172,96]);
 const d=new DataView(c.buffer);d.setBigUint64(8,1073000000000000n,true);
 d.setBigUint64(16,30000000000n,true);d.setBigUint64(24,793100000000000n,true);
 d.setBigUint64(32,1000000000n,true);
 assert.equal(v.classify(v.PUMP,c),"CURVE_SOL");
 const x=v.gross({venue:"CURVE_SOL",stake:10000000n,curveState:v.curve(c)});
 assert.equal(x.status,"ONCHAIN_GROSS_MODEL_ONLY");
 assert.equal(x.executable,false);assert.equal(x.fees_verified,false);
 c[48]=1;assert.equal(v.curve(c).status,"CURVE_COMPLETE_NO_DIRECT_ROUTE");
 const p=new Uint8Array(261);p.set([241,154,109,4,17,177,109,188]);
 const raw=BigInt.asUintN(128,-1000000000n),pd=new DataView(p.buffer);
 pd.setBigUint64(245,BigInt.asUintN(64,raw),true);pd.setBigUint64(253,raw>>64n,true);
 const pool=v.pool(p);assert.equal(pool.virtualQuote,-1000000000n);
 const y=v.gross({venue:"PUMPSWAP_SOL",stake:10000000n,poolState:pool,
  baseVault:{status:"VALID_VAULT",amount:3000000000n},
  quoteVault:{status:"VALID_VAULT",amount:3000000000n}});
 assert.equal(y.effective_quote_reserves_raw,"2000000000");
 assert.equal(y.fees_verified,false);
 assert.equal(v.gross({venue:"PUMPSWAP_SOL",stake:10000000n,poolState:pool,
  baseVault:{status:"VALID_VAULT",amount:3000000000n},
  quoteVault:{status:"VALID_VAULT",amount:500000000n}}).status,"EFFECTIVE_RESERVES_INVALID");
});
test("RPC venue verifies source wallet event and never trades",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(edge,/venueProbe=body\?\.action==="probe_venue"/);
 assert.match(edge,/needsWalletProof=buyOnly\|\|sellResearch\|\|venueProbe/);
 assert.match(edge,/getMultipleAccounts/);
 assert.match(edge,/PublicKey.findProgramAddressSync/);
 assert.match(edge,/PULSE_VENUE_READONLY_PROBE/);
 assert.match(ui,/action:"probe_venue"/);
 assert.match(html,/observedVenueBtn/);
 assert.doesNotMatch(edge,/signTransaction\(|sendTransaction\(|sendRawTransaction\(/);
});

test("missing observed pool resolves mint-bound curve and discovers PumpSwap with strict filters",()=>{
 const e=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(e,/select:"pool,signature"/);
 assert.match(e,/curvePda\]=PublicKey.findProgramAddressSync/);
 assert.match(e,/new Set\(\[\.\.\.saved\.slice\(0,8\),curvePda\.toBase58\(\)\]\)/);
 assert.match(e,/discoverPumpSwapPools\(mint\)/);
 assert.match(e,/getProgramAccounts/);
 assert.match(e,/memcmp:\{offset:43,bytes:mint\}/);
 assert.match(e,/memcmp:\{offset:75,bytes:SOL\}/);
 assert.match(e,/new PublicKey\(state.baseMint\)\)\.equals\(mintPk\)/);
 assert.match(e,/MULTIPLE_VERIFIED_POOLS_AMBIGUOUS/);
 assert.match(e,/source_pool_missing: saved.length===0/);
 assert.doesNotMatch(e,/OBSERVED_EVENT_POOL_UNKNOWN/);
});

test("pump venue fallback checks transaction signature only from scoped BUY, then mint-filtered discovery",()=>{
 const e=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(e,/select:"pool,signature"/);
 assert.match(e,/method:"getTransaction"/);
 assert.match(e,/maxSupportedTransactionVersion:0/);
 assert.match(e,/poolsFromSourceTransaction\(sig\)/);
 assert.match(e,/programId===SWAP/);
 assert.match(e,/source==="SOURCE_TRANSACTION"/);
 assert.match(e,/PUMPSWAP_DISCOVERY_RPC_UNSUPPORTED/);
 assert.doesNotMatch(e,/mint:"eq.BUY"/);
});

test("documented Pump.fun curve fees make the same-reserves roundtrip negative (no fake breakeven)",async()=>{
 const venue=await import("../supabase/functions/pulse-independent-quote/venue-observation.mjs");
 const data=new Uint8Array(49),dv=new DataView(data.buffer);
 data.set([23,183,248,55,96,216,172,96]);
 dv.setBigUint64(8,1073000000000000n,true);
 dv.setBigUint64(16,30000000000n,true);
 dv.setBigUint64(24,793100000000000n,true);
 dv.setBigUint64(32,1000000000n,true);
 const state=venue.curve(data),stake=10000000n;
 const model=venue.gross({venue:"CURVE_SOL",stake,curveState:state});
 assert.equal(model.status,"ONCHAIN_GROSS_MODEL_ONLY");
 assert.equal(model.fee_quote_status,"DOCUMENTED_FEE_STRESS_ONLY_NOT_SDK_VERIFIED");
 assert.equal(model.fees_verified,false);
 assert.equal(model.gross_sell_lamports,"9999999");
 const stress=model.fee_stress;
 assert.equal(stress.status,"DOCUMENTED_CURVE_FEE_STRESS_ONLY");
 assert.equal(stress.fee_bps_documented,125);
 assert.ok(BigInt(stress.assumed_buy_fee_lamports)>0n);
 assert.ok(BigInt(stress.assumed_sell_fee_lamports)>0n);
 assert.ok(BigInt(stress.assumed_buy_curve_input_lamports)+
  BigInt(stress.assumed_buy_fee_lamports)<=stake);
 assert.ok(BigInt(stress.assumed_sell_net_lamports)<stake);
 assert.ok(BigInt(stress.assumed_roundtrip_difference_lamports)<0n);
 assert.equal(stress.executable,false);
 assert.equal(stress.fee_account_checked,false);
 assert.equal(stress.sdk_rounding_verified,false);
});
test("PumpSwap does not inherit flat curve fee; missing fee accounts never approve trading",async()=>{
 const venue=await import("../supabase/functions/pulse-independent-quote/venue-observation.mjs");
 const bytes=new Uint8Array(245);bytes.set([241,154,109,4,17,177,109,188]);
 const pool=venue.pool(bytes),stake=10000000n;
 const model=venue.gross({venue:"PUMPSWAP_SOL",stake,poolState:pool,
  baseVault:{status:"VALID_VAULT",amount:3000000000n},
  quoteVault:{status:"VALID_VAULT",amount:3000000000n}});
 assert.equal(model.status,"ONCHAIN_GROSS_MODEL_ONLY");
 assert.equal(model.fee_stress,null);
 assert.equal(model.fee_quote_status,"PUMPSWAP_DYNAMIC_FEE_CONFIG_NOT_VERIFIED");
 assert.equal(model.executable,false);
 assert.equal(model.approvedForTrading,false);
});

test("Jupiter V2 quote-only Meta-Aggregator refuses taker, transaction and invalid prices",async()=>{
 const {makeV2QuoteUrl,validateV2Price,evaluateV2Roundtrip}=await import(
  "../supabase/functions/pulse-independent-quote/jupiter-v2-research.mjs");
 const mint="BMHrH25cgc7tcKyHLBBXAyCeLkU66REXwmAKbmjspump";
 const u=new URL(makeV2QuoteUrl(WSOL,mint,"10000000"));
 assert.equal(u.pathname,"/swap/v2/order");
 assert.equal(u.searchParams.get("inputMint"),WSOL);
 assert.equal(u.searchParams.get("outputMint"),mint);
 for(const forbidden of ["taker","payer","receiver","requestId","transaction"])
  assert.equal(u.searchParams.has(forbidden),false);
 assert.equal(makeV2QuoteUrl(WSOL,WSOL,"10000000"),null);
 assert.equal(makeV2QuoteUrl(WSOL,mint,"0"),null);
 const mk=(i,o,n,qty,router="metis")=>({
  inputMint:i,outputMint:o,inAmount:n,outAmount:qty,
  otherAmountThreshold:String(BigInt(qty)*99n/100n),
  slippageBps:100,swapMode:"ExactIn",feeBps:10,
  feeMint:o,router,transaction:null});
 const b=mk(WSOL,mint,"10000000","200000000","okx");
 const a=validateV2Price(b,{inputMint:WSOL,outputMint:mint,amount:"10000000"});
 assert.equal(a.status,"V2_QUOTE_INDICATIVE");
 assert.equal(a.router,"okx");
 assert.equal(a.executable,false);
 assert.equal(validateV2Price({...b,transaction:"base64bytes"},
  {inputMint:WSOL,outputMint:mint,amount:"10000000"}).status,
  "V2_QUOTE_ONLY_CONTRACT_VIOLATION");
 assert.equal(validateV2Price({...b,router:"unknown"},
  {inputMint:WSOL,outputMint:mint,amount:"10000000"}).status,
  "V2_QUOTE_UNVERIFIED");
 assert.equal(validateV2Price({...b,slippageBps:1000},
  {inputMint:WSOL,outputMint:mint,amount:"10000000"}).status,
  "V2_SLIPPAGE_ABOVE_RESEARCH_LIMIT");
 const now=Date.now(),t0=new Date(now-400).toISOString(),t1=new Date(now-100).toISOString();
 const sell=mk(mint,WSOL,"200000000","9500000","dflow");
 const result=evaluateV2Roundtrip({mint,stakeSol:0.01,buy:b,sell,
  buyAt:t0,sellAt:t1,sourceBuyReceivedAt:new Date(now-3600000).toISOString()});
 assert.equal(result.status,"V2_TWO_INDICATIVE_QUOTES");
 assert.equal(result.roundtrip_diff_lamports,"-500000");
 assert.equal(result.buy_router,"okx");
 assert.equal(result.sell_router,"dflow");
 assert.equal(result.fillVerified,false);
 assert.equal(result.costsComplete,false);
 assert.equal(result.approvedForTrading,false);
 assert.equal(result.transaction_exists,false);
 assert.equal(evaluateV2Roundtrip({mint,stakeSol:0.01,buy:b,
  sell:{...sell,inAmount:"100"},buyAt:t0,sellAt:t1,
  sourceBuyReceivedAt:new Date(now-1000).toISOString()}).status,
  "V2_QUOTE_UNVERIFIED");
});
test("Jupiter V2 experimental route is authenticated, monitored-BUY scoped and has no execution method",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(edge,/quoteV2Research=body\?\.action==="quote_jupiter_v2"/);
 assert.match(edge,/needsWalletProof=buyOnly\|\|sellResearch\|\|venueProbe\|\|quoteV2Research/);
 assert.ok(edge.indexOf('verifiedRegistryCategory=registry[0].category')<
  edge.indexOf('if(quoteV2Research)'));
 assert.match(edge,/async function quoteV2\(/);
 assert.match(edge,/makeV2QuoteUrl\(/);
 assert.match(edge,/evaluateV2Roundtrip\(/);
 assert.match(edge,/PULSE_JUPITER_V2_RESEARCH/);
 assert.match(ui,/action:"quote_jupiter_v2"/);
 assert.match(html,/id="jupiterV2RouteBtn"/);
 assert.doesNotMatch(edge,/sendTransaction\(|signTransaction\(|sendRawTransaction\(|\/swap\/v2\/execute/);
});

test("Jupiter V2 frontend refuses stale wallet or stake responses",()=>{
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(js,/function renderJupiterV2Quote\(/);
 assert.match(js,/function loadJupiterV2Quote\(/);
 assert.match(js,/if\(current\?\.mint!==selected\.mint\|\|current\?\.wallet!==selected\.wallet\|\|/);
 assert.match(js,/renderBuyOnlyQuote\(\);renderObservedExitQuote\(\);renderJupiterV2Quote\(\);/);
});
