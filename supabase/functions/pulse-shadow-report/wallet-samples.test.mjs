import test from "node:test";
import assert from "node:assert/strict";
import {auditWalletSamples} from "./wallet-samples.mjs";
const base={now:"2026-10-10T08:20:00Z",
 wallets:[{address:"B",category:"B",enabled:true},{address:"C",category:"C",enabled:true}],
 events:[{wallet:"C",side:"SELL",provider:"pumpdev",signature:"1",received_ts:"2026-10-10T08:15:08Z"}],
 windows:[{created_at:"2026-10-10T08:15:13Z",duration_ms:30000,provider_status:{monitored_wallets:["B","C"]}}],
 candidates:[{address:"NEW",scan_count:1,distinct_mints:1,last_seen_at:"2026-10-09T07:00:00Z"}],
 scans:[{created_at:"2026-10-09T07:00:00Z"}]};
test("no B buy observed, C sell is observational",()=>{
 const r=auditWalletSamples(base);
 assert.equal(r.b_buys,0);assert.equal(r.windows,1);
 assert.equal(r.wallets.find(x=>x.address==="B").label,"NO_EVENTS_SEEN");
 assert.equal(r.wallets.find(x=>x.address==="C").can_pass,false);
 assert.equal(r.scanner_stale,true);
 assert.equal(r.suggestions[0].evidence_status,"STALE");
 assert.equal(r.automatically_promoted_to_B,false);
});
test("observed B buy is counted only in selected windows",()=>{
 const r=auditWalletSamples({...base,events:[...base.events,{wallet:"B",side:"BUY",provider:"pumpdev",signature:"b",received_ts:"2026-10-10T08:15:01Z"}]});
 assert.equal(r.b_buys,1);
});
test("no samples do not assert chain inactivity",()=>{
 const r=auditWalletSamples({...base,windows:[]});
 assert.equal(r.wallets[0].label,"NOT_SAMPLED");
});
test("data errors not converted to zero",()=>assert.equal(auditWalletSamples({...base,available:{events:false}}).status,"DATA_UNAVAILABLE"));
test("ancient windows outside 36h event history cannot imply inactive wallets",()=>{
 const r=auditWalletSamples({...base,windows:[{created_at:"2026-10-07T08:15:13Z",duration_ms:30000,provider_status:{monitored_wallets:["B"]}}]});
 assert.equal(r.windows,0);assert.equal(r.wallets.find(x=>x.address==="B").label,"NOT_SAMPLED");
});

test("fresh repeated candidate only manual review",()=>{
 const r=auditWalletSamples({...base,candidates:[{address:"X",scan_count:3,distinct_mints:2,last_seen_at:"2026-10-10T08:10:00Z"}]});
 assert.equal(r.suggestions[0].evidence_status,"REVIEW_ONLY");
 assert.equal(r.suggestions[0].manual_review_only,true);
});
test("reject partial inputs",()=>assert.throws(()=>auditWalletSamples({...base,events:null}),TypeError));
