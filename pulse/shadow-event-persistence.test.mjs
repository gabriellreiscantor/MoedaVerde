import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {persistCapturedEvents,uniqueEventEvidence,EVENT_WRITE_BATCH_ROWS} from "../supabase/functions/pulse-benchmark-feeds/event-persistence.mjs";
const USER="11111111-1111-4111-8111-111111111111";
const api={userId:USER,url:"https://example.supabase.test",key:"test-service-key"};
const event=(signature,provider="pumpdev")=>({
  provider,signature,wallet:"wallet",mint:"mint",side:"BUY",
  solAmount:1,tokenAmount:2,pool:"pump",sourceEventTsMs:null,
  receivedTsMs:Date.parse("2026-10-10T22:30:00Z"),raw:{signature,quoteMint:"SOL"}
});
const k=e=>e.provider+":"+e.signature;
function makeServer({initial=[],dropFirst=[],dropAlways=[]}={}){
 const persisted=new Map(initial.map(x=>[k(x),x]));
 const firstDrop=new Set(dropFirst),never=new Set(dropAlways);
 const inserts=[],verifications=[];
 const request=async(input,opts={})=>{
  const uri=new URL(String(input));
  assert.equal(uri.pathname,"/rest/v1/pulse_events");
  if(opts.method==="POST"){
   assert.equal(uri.searchParams.get("on_conflict"),"user_id,provider,signature");
   assert.equal(uri.searchParams.get("select"),"provider,signature");
   const rows=JSON.parse(opts.body);
   assert.ok(rows.length<=EVENT_WRITE_BATCH_ROWS);
   inserts.push(rows);
   const out=[];
   for(const row of rows){
    if(never.has(k(row)))continue;
    if(firstDrop.delete(k(row)))continue;
    if(!persisted.has(k(row))){
      persisted.set(k(row),row);
      out.push({provider:row.provider,signature:row.signature});
    }
   }
   return new Response(JSON.stringify(out),{status:201});
  }
  assert.equal(opts.method,undefined);
  assert.equal(uri.searchParams.get("user_id"),"eq."+USER);
  const provider=uri.searchParams.get("provider")?.slice(3);
  const raw=uri.searchParams.get("signature")||"";
  const signatures=[...raw.matchAll(/"([^"]+)"/g)].map(x=>x[1]);
  assert.ok(signatures.length<=20);
  verifications.push({provider,signatures});
  const present=signatures.filter(signature=>persisted.has(provider+":"+signature))
   .map(signature=>({provider,signature}));
  return new Response(JSON.stringify(present),{status:200});
 };
 return {request,persisted,inserts,verifications};
}
test("normal delivery verifies every signal-backed event and does not expose secrets",async()=>{
 const rows=[event("A"),event("B","pumpportal")],db=makeServer();
 const x=await persistCapturedEvents({...api,events:rows,request:db.request});
 assert.equal(x.status,"VERIFIED_EVENT_ROWS");
 assert.equal(x.verified_event_count,2);
 assert.equal(x.insert_response_count,2);
 assert.equal(x.missing_event_count,0);
 assert.equal(db.verifications.length,0);
 assert.equal(JSON.stringify(x).includes(api.key),false);
});
test("a missing event response causes verification and one retry, not a false green result",async()=>{
 const rows=[event("A"),event("B"),event("C")],db=makeServer({dropFirst:["pumpdev:B"]});
 const x=await persistCapturedEvents({...api,events:rows,request:db.request});
 assert.equal(x.verified_event_count,3);
 assert.equal(x.recovered_on_retry_count,1);
 assert.equal(db.verifications.length,1);
 assert.equal(db.persisted.has("pumpdev:B"),true);
});
test("permanently absent row fails closed rather than saving signals without event evidence",async()=>{
 const db=makeServer({dropAlways:["pumpdev:LOST"]});
 await assert.rejects(()=>persistCapturedEvents({...api,events:[event("OK"),event("LOST")],request:db.request}),
  /EVENT_PERSIST_INCOMPLETE_1_OF_2/);
 assert.equal(db.persisted.has("pumpdev:OK"),true);
 assert.equal(db.persisted.has("pumpdev:LOST"),false);
});
test("preexisting idempotent event is verified in DB, not confused with lost insert",async()=>{
 const db=makeServer({initial:[event("SAME")]});
 const x=await persistCapturedEvents({...api,events:[event("SAME"),event("NEW")],request:db.request});
 assert.equal(x.insert_response_count,1);
 assert.equal(x.preexisting_verified_count,1);
 assert.equal(x.verified_event_count,2);
});
test("large event bursts are chunked and signature keys deduped independently per provider",async()=>{
 const list=Array.from({length:355},(_,i)=>event("SIG"+i));
 list.push(event("SIG0"));
 list.push(event("SIG0","pumpportal"));
 const db=makeServer();
 const x=await persistCapturedEvents({...api,events:list,request:db.request});
 assert.equal(x.captured_count,357);
 assert.equal(x.unique_event_count,356);
 assert.equal(x.verified_event_count,356);
 assert.equal(db.inserts.length,3);
 assert.ok(db.inserts.every(xs=>xs.length<=EVENT_WRITE_BATCH_ROWS));
});
test("invalid feed evidence rejects before any database insert",async()=>{
 assert.throws(()=>uniqueEventEvidence([event("")]),TypeError);
 assert.throws(()=>uniqueEventEvidence([null]),TypeError);
 const db=makeServer();
 await assert.rejects(()=>persistCapturedEvents({...api,events:[{...event("A"),side:"UNKNOWN"}],request:db.request}),
  /EVENT_EVIDENCE_INVALID/);
 assert.equal(db.inserts.length,0);
});

test("benchmark verifies durable events before signal writes and stores audit metadata",()=>{
 const code=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts",import.meta.url),"utf8");
 const verified=code.indexOf("const eventPersistence=await persistEvents(userId,captured)");
 const writeSignals=code.indexOf("await persistSignals(userId,");
 assert.ok(verified>=0&&writeSignals>verified);
 assert.match(code,/event_persistence: eventPersistence/);
 assert.match(code,/activity_sample_capped_wallets:/);
 assert.match(code,/observeCs\.map\(async wallet/);
 assert.match(code,/activity_rows:activityRows/);
});

test("websocket capture is closed synchronously before any asynchronous writes",()=>{
 const code=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts",import.meta.url),"utf8");
 const handler=code.indexOf("ws.onmessage = (message) => {");
 const guard=code.indexOf("if (!captureActive) return;",handler);
 const receive=code.indexOf("const receivedTsMs = Date.now();",handler);
 const timer=code.indexOf("await new Promise((resolve) => setTimeout(resolve, durationMs));");
 const close=code.indexOf("captureActive = false;",timer);
 const snapshot=code.indexOf("const eventsAtCaptureClose = captured.length;",timer);
 const sockets=code.indexOf('ws.close(1000, "benchmark-complete")',timer);
 const persist=code.indexOf("const eventPersistence=await persistEvents(userId,captured)",timer);
 const signals=code.indexOf("await persistSignals(userId,",timer);
 assert.ok(handler>=0&&handler<guard&&guard<receive);
 assert.ok(timer>=0&&timer<close&&close<snapshot&&snapshot<sockets&&sockets<persist&&persist<signals);
 assert.match(code,/signalBySignature\.size!==signalsAtCaptureClose/);
 assert.match(code,/captured\.length!==eventsAtCaptureClose/);
 assert.match(code,/eventPersistence\.verified_event_count!==eventPersistence\.unique_event_count/);
 assert.match(code,/throw new Error\("CAPTURE_PERSISTENCE_SNAPSHOT_MISMATCH"\)/);
 assert.match(code,/capture_closed_before_persist=true/);
});
