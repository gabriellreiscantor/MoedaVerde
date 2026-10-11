import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildRecurrenceRadar,RADAR_SCAN_LIMIT,RADAR_CANDIDATE_ROWS_LIMIT,RADAR_INDEPENDENCE_GAP_MS} from "./recurrence-radar.mjs";
const now=Date.parse("2026-10-11T01:00:00Z");
const a="BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const b="C9nUBXomUT9HZksfdFtG23krkB4zftuqBj1boKHYkbmX";
const c="9JhbsjpSQJVGst9aWhuR7MEJLwYaTSWHYNHWLTGwm51j";
const m1="26iF26BuYRTfZr4hyWHAN4kz59Z4DcBdM84DgNL6pump";
const m2="2GbVgxAp1hGvmKW7JpyPN23VuS1SF2yCeGxg952Dpump";
const m3="BJGUX79HerhtoJk8dMXB4cCeCWniMx58oQfRqh8upump";
const window=(id,t,count=1)=>({id,created_at:t,status:"complete",mode:"shadow",candidate_count:count});
const row=(scan_id,address,mints=[m1],buy=1,sol=1)=>({
 scan_id,address,buy_count:buy,buy_sol_total:sol,unique_mints:mints.length,
 raw_summary:{mints}
});
test("older recurring wallet outranks a recent one-scan whale without generating approval",()=>{
 const scans=[
  window("s1","2026-10-09T06:32:24Z"),
  window("s2","2026-10-09T06:42:31Z"),
  window("s3","2026-10-10T18:43:11Z"),
  window("s4","2026-10-11T00:12:11Z",2)
 ];
 const rows=[
  row("s1",a,[m1],6,0.4),row("s2",a,[m2],22,0.7),
  row("s3",a,[m3],7,0.6),
  row("s4",b,[m3],1,4.177778),
  row("s4",c,[m2],2,3.456835)
 ];
 const radar=buildRecurrenceRadar(scans,rows,[{address:a,category:"C",enabled:true}],now);
 assert.equal(radar.status,"VERIFIED_BOUNDED_RADAR");
 assert.equal(radar.wallets_found,3);
 assert.equal(radar.independently_repeated,1);
 assert.equal(radar.recurring_multi_mint,1);
 assert.equal(radar.ranked[0].address,a);
 assert.deepEqual([radar.ranked[0].scans_seen,radar.ranked[0].independent_scans,
  radar.ranked[0].distinct_mints,radar.ranked[0].buys],[3,3,3,35]);
 assert.equal(radar.ranked[0].status,"RECURRING_MULTI_TOKEN");
 assert.equal(radar.ranked[0].registry_category,"C");
 assert.ok(radar.ranked.slice(1).every(x=>x.status==="ONE_SCAN_ONLY"));
 assert.equal(radar.approved_for_B_promotion,false);
 assert.equal(radar.approved_for_execution,false);
 assert.ok(radar.ranked.every(x=>x.automatically_promoted===false&&x.approved_for_copy===false));
});
test("two scans separated by <5 minutes are NOT independent evidence",()=>{
 const scans=[window("s1","2026-10-10T18:00:00Z"),window("s2","2026-10-10T18:01:00Z")];
 const radar=buildRecurrenceRadar(scans,[row("s1",a,[m1]),row("s2",a,[m2])],[],now);
 assert.equal(RADAR_INDEPENDENCE_GAP_MS,300000);
 assert.equal(radar.ranked[0].scans_seen,2);
 assert.equal(radar.ranked[0].independent_scans,1);
 assert.equal(radar.ranked[0].status,"REPEAT_TOO_CLOSE");
 assert.equal(radar.independently_repeated,0);
});
test("different scans separated by 5 min for the same token are disclosed as single-token recurrence",()=>{
 const scans=[window("s1","2026-10-10T18:00:00Z"),window("s2","2026-10-10T18:05:00Z")];
 const radar=buildRecurrenceRadar(scans,[row("s1",a,[m1]),row("s2",a,[m1])],[],now);
 assert.equal(radar.ranked[0].status,"RECURRING_SAME_TOKEN");
 assert.equal(radar.independently_repeated,1);
 assert.equal(radar.recurring_multi_mint,0);
});
test("missing candidate rows or duplicate evidence never produces a misleading zero",()=>{
 const scans=[window("s1","2026-10-10T18:00:00Z",2)];
 const x=buildRecurrenceRadar(scans,[row("s1",a)],[],now);
 assert.equal(x.status,"INCOMPLETE_SOURCE");
 assert.equal(x.reason,"MISSING_CANDIDATE_ROWS");
 assert.equal(x.wallets_found,null);
 const y=buildRecurrenceRadar([window("s1","2026-10-10T18:00:00Z",2)],
   [row("s1",a),row("s1",a)],[],now);
 assert.equal(y.reason,"INCONSISTENT_CANDIDATE_EVIDENCE");
});
test("do not silently accept capped queries, forged mints or future scanners",()=>{
 const scans=[window("s1","2026-10-10T18:00:00Z")];
 assert.equal(RADAR_SCAN_LIMIT,20);
 assert.equal(RADAR_CANDIDATE_ROWS_LIMIT,401);
 const capped=buildRecurrenceRadar(scans,Array(RADAR_CANDIDATE_ROWS_LIMIT).fill(row("s1",a)),[],now);
 assert.equal(capped.reason,"CANDIDATE_RESULT_CAPPED");
 assert.equal(buildRecurrenceRadar(scans,[{...row("s1",a),raw_summary:{mints:["INVALID"]}}],[],now).reason,
  "INCONSISTENT_CANDIDATE_EVIDENCE");
 const later=[window("s1","2026-10-11T01:01:00Z")];
 assert.equal(buildRecurrenceRadar(later,[row("s1",a)],[],now).reason,"UNTRUSTED_SCAN_CATALOG");
});
test("empty verified scanner is different from missing source",()=>{
 const empty=buildRecurrenceRadar([],[],[],now);
 assert.equal(empty.status,"NO_COMPLETED_SCANS");
 assert.equal(empty.independently_repeated,0);
 const withZero=buildRecurrenceRadar([window("s1","2026-10-10T18:00:00Z",0)],[],[],now);
 assert.equal(withZero.status,"VERIFIED_BOUNDED_RADAR");
 assert.equal(withZero.wallets_found,0);
});
test("Scanner UI shows read-only radar and uses real SCANNER 1 · DESCOBRIR WALLETS · 30S action",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(html,/id="recurrenceRadarCard"/);
 assert.match(html,/id="radarRows"/);
 assert.match(html,/<button id="scanWalletsBtn"[^>]*>SCANNER 1 · DESCOBRIR WALLETS · 30S<\/button>/);
 assert.match(js,/import \{buildRecurrenceRadar,RADAR_SCAN_LIMIT,RADAR_CANDIDATE_ROWS_LIMIT\}/);
 assert.match(js,/\.in\("scan_id",scans\.map\(x=>x\.id\)\)/);
 assert.match(js,/buildRecurrenceRadar\(scans,samples,state\.wallets,Date\.now\(\)\)/);
 assert.match(js,/function renderRecurrenceRadar\(\)/);
 assert.match(js,/renderRecurrenceRadar\(\)/);
 assert.doesNotMatch(js,/automaticallyPromoteRadarWallet/);
});
