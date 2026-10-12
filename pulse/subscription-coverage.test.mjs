import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createSubscriptionCoverageAudit} from "../supabase/functions/pulse-scan-auto/subscription-coverage.mjs";
const mint="So11111111111111111111111111111111111111112";
test("request does not imply ACK or complete market data",()=>{const a=createSubscriptionCoverageAudit();a.requestNewToken(1000);a.requestToken(mint,1100);const r=a.snapshot(2100);assert.equal(r.requested_mints_without_key_ack,1);assert.equal(r.subscription_evidence_status,"REQUESTED_UNVERIFIED");assert.equal(r.market_coverage_proven,false);assert.equal(r.requested_exposure_ms_total,1000);});
test("unattributed subscribed frames do not fabricate per-key ACK",()=>{const a=createSubscriptionCoverageAudit();a.requestToken(mint,1000);a.observeControl({type:"subscribed",message:"ok"});const r=a.snapshot(2000);assert.equal(r.unique_mints_with_explicit_key_ack,0);assert.equal(r.unattributed_subscribed_frames,1);});
test("only explicit method and active matching key is acknowledged",()=>{const a=createSubscriptionCoverageAudit();a.requestToken(mint,1000);a.observeControl({type:"subscribed",method:"subscribeTokenTrade",keys:[mint]});assert.equal(a.snapshot(1500).unique_mints_with_explicit_key_ack,1);a.unrequestToken(mint,1700);assert.equal(a.snapshot(1900).requested_exposure_ms_total,700);});
test("late ACK cannot qualify a previously unsubscribed mint",()=>{const a=createSubscriptionCoverageAudit();a.requestToken(mint,1000);a.unrequestToken(mint,1100);a.observeControl({type:"subscribed",method:"subscribeTokenTrade",keys:[mint]});assert.equal(a.snapshot(3000).unique_mints_with_explicit_key_ack,0);});
test("observed trades do not imply attributable ACK",()=>{const a=createSubscriptionCoverageAudit();a.requestToken(mint,1000);a.observeTrade(mint);assert.equal(a.snapshot(2000).unique_mints_with_trade_observed,1);assert.equal(a.snapshot(2000).unique_mints_with_explicit_key_ack,0);});
test("connected socket with soft quota is degraded",()=>{const a=createSubscriptionCoverageAudit();a.observeControl({type:"connectionStatus",message:"soft throttle quota exceeded"});assert.equal(a.snapshot(2000).quota_or_throttle_control_frames,1);});
test("token rotation sums requested exposure only",()=>{const a=createSubscriptionCoverageAudit();a.requestToken(mint,1000);a.unrequestToken(mint,5000);a.requestToken(mint,6000);assert.equal(a.snapshot(8000).requested_exposure_ms_total,6000);});
test("scanner copies are identical and integrated after dedupe",()=>{
 const paths=["pulse-scan-auto","pulse-scan-wallets"];
 const helpers=paths.map(dir=>readFileSync(new URL(`../supabase/functions/${dir}/subscription-coverage.mjs`,import.meta.url),"utf8"));
 assert.equal(helpers[0],helpers[1]);
 for(const dir of paths){
  const src=readFileSync(new URL(`../supabase/functions/${dir}/index.ts`,import.meta.url),"utf8");
  for(const marker of ["subscriptionAudit.requestToken(mint,Date.now());","subscriptionAudit.observeControl(raw);","subscriptionAudit.observeTrade(mint);","subscription_coverage:subscriptionCoverage","PROVIDER_QUOTA_OR_THROTTLE_SIGNAL"])
   assert.ok(src.includes(marker),marker);
  assert.ok(src.indexOf("subscriptionAudit.observeTrade(mint);")>src.indexOf("const dedupeResult=tradeDeduper.check(raw);"));
 }
});
