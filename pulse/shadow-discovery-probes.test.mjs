import test from "node:test";
import assert from "node:assert/strict";
import { selectDiscoveryProbeCandidates, DISCOVERY_PROBE_MAX } from "../supabase/functions/pulse-benchmark-feeds/discovery-probes.mjs";
import { selectProbeWallets } from "../supabase/functions/pulse-benchmark-feeds/probe-rotation.mjs";
const B="9qz7cWBqYBP2TnGfzMmxX64G4PQip7HtogjPBBnMhWpw";
const C="4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1";
const X="BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const now=Date.parse("2026-10-10T19:45:00Z");
const candidate={address:X,qualification:"REPEAT_CANDIDATE",scan_count:3,
 distinct_mints:5,buy_sol_total:1.701057,last_seen_at:"2026-10-10T18:43:11Z"};

test("recurring below-three-SOL candidate may be observed only as temporary C",()=>{
 const rows=selectDiscoveryProbeCandidates([candidate],[{address:B,category:"B"},{address:C,category:"C"}],now);
 assert.equal(rows.length,1);
 assert.equal(rows[0].category,"C");
 assert.equal(rows[0].probe_source,"DISCOVERY_OBSERVE_ONLY");
 assert.equal(rows[0].stake_multiplier,1);
 assert.equal(rows[0].address,X);
 assert.equal(rows[0].buy_sol_total,1.701057);
});
test("never sample disabled, blocked or already registered wallets",()=>{
 const existing=[{address:X,category:"BLOCKED",enabled:false}];
 assert.deepEqual(selectDiscoveryProbeCandidates([candidate],existing,now),[]);
 assert.deepEqual(selectDiscoveryProbeCandidates([candidate],[{address:X,category:"C",enabled:false}],now),[]);
});
test("reject stale, future, missing evidence and one-scan whales",()=>{
 const invalid=[
  {...candidate,last_seen_at:"2026-10-08T19:00:00Z"},
  {...candidate,last_seen_at:"2026-10-12T19:00:00Z"},
  {...candidate,scan_count:1},
  {...candidate,distinct_mints:1},
  {...candidate,buy_sol_total:0},
  {...candidate,qualification:"ONE_SCAN_ONLY"},
  {...candidate,address:"INVALIDADDRESS"}
 ];
 for(const c of invalid)assert.equal(selectDiscoveryProbeCandidates([c],[],now).length,0);
});
test("at most one candidate; B priority and max two monitored wallets remain",()=>{
 const rows=selectDiscoveryProbeCandidates([candidate,candidate],[],now);
 assert.equal(rows.length,DISCOVERY_PROBE_MAX);
 const roster=[{address:B,category:"B",enabled:true},{address:C,category:"C",enabled:true},...rows];
 const selections=Array.from({length:6},(_,i)=>selectProbeWallets(roster,i,2).selected);
 assert.ok(selections.every(s=>s.length<=2 && s[0].address===B));
 assert.ok(selections.some(s=>s[1].address===X));
 assert.ok(selections.some(s=>s[1].address===C));
 assert.ok(selections.every(s=>s[1].category==="C"));
});
test("bad candidate data fails closed",()=>{
 assert.throws(()=>selectDiscoveryProbeCandidates(null,[],now),TypeError);
 assert.throws(()=>selectDiscoveryProbeCandidates([],null,now),TypeError);
});
