import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=path=>readFileSync(new URL(path, import.meta.url),"utf8");

test("scanner streams rotating launches and tracks actual subscribe requests",()=>{
  const s=read("../supabase/functions/pulse-scan-wallets/index.ts");
  assert.match(s,/createTokenRotation\(/);
  assert.match(s,/rotation\.onLaunch\(mint, now\)/);
  assert.match(s,/rotation\.rotate\(Date\.now\(\)\)/);
  assert.match(s,/rotation\.isActive\(mint\)/);
  assert.match(s,/unsubscribeTokenTrade/);
  assert.match(s,/subscription_requests_not_provider_acknowledgements: true/);
  assert.match(s,/discovery_coverage:/);
  assert.doesNotMatch(s,/tokenSet\.size < MAX_TOKENS/);
});

test("wallet benchmark queries full active B-C registry before five-slot selection",()=>{
  const s=read("../supabase/functions/pulse-benchmark-feeds/index.ts");
  assert.match(s,/selectActivityAwareProbeWallets\(/);
  assert.match(s,/activity_lookup_status:/);
  assert.match(s,/activity_priority_selected:/);
  assert.match(s,/probe_coverage: discoveryProbeCoverage/);
  assert.match(s,/selectDiscoveryProbeCandidates\(rows, all, Date\.now\(\)\)/);
  assert.match(s,/probe_source: sourceByWallet\.get\(event\.wallet\)/);
  assert.match(s,/discovery_selected: probes\.filter/);
  assert.match(s,/limit: "100"/);
  assert.match(s,/subscribeAccountTrade/);
  assert.match(s,/shadow_position_cap: MAX_SHADOW_POSITIONS/);
});

test("dashboard labels sequential coverage as partial, not five total tokens",()=>{
  const html=read("./index.html"),js=read("./dashboard.js");
  assert.match(html,/id="scanCoverage"/);
  assert.match(html,/máx|simultâneos/);
  assert.match(js,/discovery_coverage/);
  assert.match(js,/probe_coverage/);
});

test("discovery stays shadow-only without live orders",()=>{
  const s=read("../supabase/functions/pulse-scan-wallets/index.ts");
  assert.match(s,/mode: "shadow"/);
  assert.doesNotMatch(s,/sendTransaction\(/);
  assert.doesNotMatch(s,/signTransaction\(/);
});
