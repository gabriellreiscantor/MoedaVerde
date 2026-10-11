import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
 TARGETED_SERIES_WINDOWS,TARGETED_SERIES_WINDOW_MS,TARGETED_SERIES_GAP_MS,TARGETED_HISTORY_LIMIT,
 canContinueTargetedSeries,isCurrentTargetedScan,summarizeTargetedHistory
} from "./targeted-series.mjs";
const scanId="35ef13f9-e35e-48f5-bf30-d7c5571ed3c8";
const otherScan="f1e11a00-1111-4111-8111-bccccccccccc";
const a="C9nUBXomUT9HZksfdFtG23krkB4zftuqBj1boKHYkbmX";
const b="9JhbsjpSQJVGst9aWhuR7MEJLwYaTSWHYNHWLTGwm51j";
const now=Date.parse("2026-10-11T00:35:00Z");
const scan={id:scanId,created_at:"2026-10-11T00:12:11Z",status:"complete"};
const obs=(wallet,buy=0,sell=0)=>({address:wallet,category:"C",
 observed_events:buy+sell,observed_buys:buy,observed_sells:sell,
 distinct_mints:buy||sell?1:0,automatically_promoted:false,execution_proven:false});
const window=(date,ao,bo,id=scanId,patch={})=>{
 const observations=[ao,bo],total=observations.reduce((n,x)=>n+x.observed_events,0);
 return {created_at:date,pumpdev_events:total,pumpportal_events:0,
 provider_status:{probe_mode:"CANDIDATE_OBSERVE_ONLY",
  targeted_observation:{scan_id:id,observations,approved_for_copy:false,real_trades:false},
  event_persistence:{status:"VERIFIED_EVENT_ROWS",captured_count:total,
   unique_event_count:total,verified_event_count:total,missing_event_count:0,
   capture_closed_before_persist:true},...patch}};
};
test("three supervised windows with bounded explicit breaks and history",()=>{
 assert.equal(TARGETED_SERIES_WINDOWS,3);
 assert.equal(TARGETED_SERIES_WINDOW_MS,30000);
 assert.equal(TARGETED_SERIES_GAP_MS,30000);
 assert.ok(TARGETED_HISTORY_LIMIT>=12);
});
test("stop, hidden tab, different user or stale/changed scan all stop the sequence",()=>{
 const base={windows:1,stopRequested:false,pageVisible:true,sameUser:true,scanValid:true};
 assert.deepEqual(canContinueTargetedSeries(base),{continue:true,reason:"CONTINUE"});
 for(const [field,reason,value] of [
  ["stopRequested","STOP_REQUESTED",true],["pageVisible","PAGE_NOT_VISIBLE",false],
  ["sameUser","SESSION_CHANGED",false],["scanValid","SCAN_EXPIRED_OR_CHANGED",false]
 ]){
  assert.equal(canContinueTargetedSeries({...base,[field]:value}).reason,reason);
 }
 assert.equal(canContinueTargetedSeries({...base,windows:3}).reason,"SERIES_LIMIT_REACHED");
 assert.equal(isCurrentTargetedScan(scan,scanId,now),true);
 assert.equal(isCurrentTargetedScan(scan,otherScan,now),false);
 assert.equal(isCurrentTargetedScan({...scan,created_at:"2026-10-09T00:10:00Z"},scanId,now),false);
});
test("persisted windows independently count BUY opportunities per wallet (not profits)",()=>{
 const raw=[
  window("2026-10-11T00:30:00Z",obs(a,1),obs(b,0)),
  window("2026-10-11T00:28:30Z",obs(a,0,2),obs(b,1)),
  window("2026-10-11T00:27:00Z",obs(a,2),obs(b,0)),
  window("2026-10-11T00:26:00Z",obs(a,50),obs(b,50),otherScan),
 ];
 const result=summarizeTargetedHistory(raw,scanId);
 assert.equal(result.status,"VERIFIED_WINDOW_HISTORY");
 assert.equal(result.windows,3);
 assert.equal(result.other_scan_windows,1);
 const aa=result.by_wallet.find(x=>x.address===a),bb=result.by_wallet.find(x=>x.address===b);
 assert.deepEqual([aa.windows,aa.buy_windows,aa.event_windows,aa.buys,aa.sells],[3,2,3,3,2]);
 assert.deepEqual([bb.windows,bb.buy_windows,bb.buys,bb.sells],[3,1,1,0]);
 assert.equal(result.approved_for_copy,false);
 assert.equal(result.automatic_promotion,false);
});
test("incomplete persistence, forged approval or missing capture guard are excluded",()=>{
 const good=window("2026-10-11T00:30:00Z",obs(a),obs(b));
 const unverified=window("2026-10-11T00:31:00Z",obs(a,2),obs(b,1),scanId,{
   event_persistence:{status:"VERIFIED_EVENT_ROWS",captured_count:3,
    unique_event_count:3,verified_event_count:2,missing_event_count:1,capture_closed_before_persist:true}
 });
 const badPromotion=window("2026-10-11T00:32:00Z",obs(a),obs(b),scanId,{
   targeted_observation:{scan_id:scanId,approved_for_copy:true,real_trades:false,
    observations:[obs(a),obs(b)]}
 });
 const missingGuard=window("2026-10-11T00:33:00Z",obs(a),obs(b),scanId,{
   event_persistence:{status:"VERIFIED_EVENT_ROWS",captured_count:0,
    unique_event_count:0,verified_event_count:0,missing_event_count:0}
 });
 const result=summarizeTargetedHistory([good,unverified,badPromotion,missingGuard],scanId);
 assert.equal(result.status,"PARTIAL_HISTORY_GAPS");
 assert.equal(result.windows,1);
 assert.equal(result.unverified_windows,3);
});
test("front-end has the exact buttons, reads persisted windows and enforces visibility and scan pin",()=>{
 const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 const backend=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts",import.meta.url),"utf8");
 assert.match(html,/id="targetSeriesBtn"[^>]*>TOP 2 DO SCANNER 1 · 3 JANELAS<\/button>/);
 assert.match(html,/id="targetSeriesStopBtn"[^>]*>PARAR APÓS A JANELA<\/button>/);
 assert.match(html,/id="targetHistoryRows"/);
 assert.match(js,/\.contains\("provider_status",\{probe_mode:"CANDIDATE_OBSERVE_ONLY"\}\)/);
 assert.match(js,/\.limit\(TARGETED_HISTORY_LIMIT\)/);
 assert.match(js,/el\("targetSeriesBtn"\)\.onclick=startTargetedSeries/);
 assert.match(js,/body:\{duration_ms:TARGETED_SERIES_WINDOW_MS,mode:"candidate_observation",expected_scan_id:scanId\}/);
 assert.match(js,/canContinueTargetedSeries\(/);
 assert.match(js,/for\(let elapsed=0;elapsed<TARGETED_SERIES_GAP_MS;elapsed\+=1000\)/);
 assert.match(js,/document\.visibilityState==="visible"/);
 assert.match(js,/summarizeTargetedHistory\(/);
 assert.match(backend,/return json\(\{ok:false,error:"TARGETED_SCANNER_CHANGED"/);
 assert.match(backend,/const decision = targetedMode \? "SKIP" : gate\.decision/);
 assert.match(backend,/if\(targetedMode && \(passSignals!==0\|\|shadowEntries\.length!==0\)\)/);
 assert.doesNotMatch(backend,/sendTransaction\(/);
});
