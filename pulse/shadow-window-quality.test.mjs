import test from "node:test";
import assert from "node:assert/strict";
import {buildWindowEventQueries,fetchWindowEventEvidence,SAMPLE_WINDOW_EVENT_CAP} from "../supabase/functions/pulse-shadow-report/wallet-window-evidence.mjs";
import {auditSignalSourceQuality} from "../supabase/functions/pulse-shadow-report/signal-source-quality.mjs";
import {auditWalletSamples} from "../supabase/functions/pulse-shadow-report/wallet-samples.mjs";
const B="9qz7cWBqYBP2TnGfzMmxX64G4PQip7HtogjPBBnMhWpw";
const C="BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const at="2026-10-10T23:40:44.866Z",time=Date.parse(at);
const win=(end=at)=>({created_at:end,duration_ms:30000,pumpportal_events:0,
 provider_status:{monitored_wallets:[B,C],shadow_quote_quality:{pass_signals:0,quoted_entries:0},
 latency_observability:{source_timestamps_present:0}}});
const e=(wallet,id,side="BUY")=>({wallet,mint:"mint"+id,signature:"sig"+id,
 side,provider:"pumpdev",received_ts:new Date(time-6000).toISOString()});
const params={url:"https://test.supabase.co",access:{headers:{Authorization:"Bearer TEST"}},userId:"user-1"};
function requestByWindows(rows){
 const visited=[];
 const request=async(uri,access)=>{
  assert.equal(access.headers.Authorization,"Bearer TEST");
  const u=new URL(uri);visited.push(u);
  assert.equal(u.pathname,"/rest/v1/pulse_events");
  assert.equal(u.searchParams.get("user_id"),"eq.user-1");
  assert.equal(u.searchParams.get("limit"),String(SAMPLE_WINDOW_EVENT_CAP));
  assert.match(u.searchParams.get("wallet")||"",/^in\.\(/);
  return new Response(JSON.stringify(rows[visited.length-1]||[]),{status:200});
 };
 return {request,visited};
}
test("each benchmark window is fetched independently, without a globally truncated 1000-event result",async()=>{
 const inputs=[win(),win(new Date(time-34000).toISOString())];
 const rows=[Array.from({length:670},(_,i)=>e(C,i)),
             Array.from({length:630},(_,i)=>({...e(C,1000+i),received_ts:new Date(time-38000).toISOString()}))];
 rows[0].push(e(B,"b1"));
 rows[1].push(e(B,"b2"));
 const db=requestByWindows(rows);
 const result=await fetchWindowEventEvidence({...params,windows:inputs,request:db.request});
 assert.equal(result.status,"COMPLETE_WINDOW_SAMPLE");
 assert.equal(result.window_count,2);
 assert.equal(result.sampled_event_count,1302);
 assert.equal(db.visited.length,2);
 assert.notEqual(db.visited[0].searchParams.get("received_ts"),db.visited[1].searchParams.get("received_ts"));
 assert.equal(result.events.filter(x=>x.wallet===B).length,2);
});
test("capped single window fails closed, never reports an absence of B buys",async()=>{
 const db=requestByWindows([Array.from({length:1000},(_,i)=>e(C,i))]);
 const result=await fetchWindowEventEvidence({...params,windows:[win()],request:db.request});
 assert.equal(result.status,"WINDOW_EVENT_CAP_REACHED");
 assert.equal(result.capped_windows,1);
 assert.deepEqual(result.events,[]);
});
test("bad wallet or unreadable source cannot become an empty successful sample",async()=>{
 assert.throws(()=>buildWindowEventQueries([{created_at:at,duration_ms:30000,
  provider_status:{monitored_wallets:["C_FAKE"]}}],"user-1"),TypeError);
 const out=await fetchWindowEventEvidence({...params,windows:[win()],
  request:async()=>new Response("denied",{status:403})});
 assert.equal(out.status,"WINDOW_EVIDENCE_UNAVAILABLE");
});
test("overlapping boundaries dedupe provider+signature and preserve B sample",async()=>{
 const single=e(B,"1");
 const db=requestByWindows([[single,e(C,"2")],[single]]);
 const r=await fetchWindowEventEvidence({...params,windows:[win(),win(new Date(time+2000).toISOString())],request:db.request});
 assert.equal(r.sampled_event_count,2);
 const sample=auditWalletSamples({wallets:[{address:B,category:"B",enabled:true},{address:C,category:"C",enabled:true}],
  events:r.events,windows:[win()],candidates:[],scans:[],now:at,
  available:{wallets:true,events:true,windows:true,candidates:true,scans:true}});
 assert.equal(sample.status,"SHADOW_SAMPLED_WALLET_ACTIVITY");
 assert.equal(sample.b_buys,1);
 const audit=auditSignalSourceQuality(sample,[win()],r,time);
 assert.equal(audit.status,"OBSERVATION_ONLY_NOT_VALIDATED");
 assert.equal(audit.b_buy_events,1);
 assert.equal(audit.c_buy_events,1);
 assert.equal(audit.approved_for_B_promotion,false);
 assert.equal(audit.approved_for_live_execution,false);
 assert.ok(audit.blockers.includes("NO_RECENT_PASS"));
});
test("C activity does not make B eligible, B zero sample remains an explicit blocker",()=>{
 const fake={status:"SHADOW_SAMPLED_WALLET_ACTIVITY",windows:6,scanner_stale:true,
  wallets:[{category:"B",selected_windows:6,buy_events:0},{category:"C",selected_windows:3,buy_events:959}]};
 const audit=auditSignalSourceQuality(fake,[win()],{status:"COMPLETE_WINDOW_SAMPLE",sampled_event_count:959});
 assert.equal(audit.b_buy_events,0);
 assert.equal(audit.c_buy_events,959);
 assert.ok(audit.blockers.includes("NO_B_BUY_IN_SAMPLED_WINDOWS"));
 assert.equal(audit.approved_for_B_promotion,false);
 assert.equal(audit.approved_for_live_execution,false);
 const unknown=auditSignalSourceQuality({...fake,status:"DATA_UNAVAILABLE"},[],{status:"COMPLETE_WINDOW_SAMPLE"});
 assert.equal(unknown.status,"INCONCLUSIVE_EVIDENCE");
});
