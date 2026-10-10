import test from "node:test";
import assert from "node:assert/strict";
import {openTradeCompareAndSetFilter,verifiedPatchAck} from "./exit-persist-guard.mjs";
test("new OPEN position gets null CAS filter",()=>{
 const q=openTradeCompareAndSetFilter("a","u",null);
 assert.equal(q.status,"eq.OPEN");assert.equal(q.last_mark_ts,"is.null");
 assert.equal(q.id,"eq.a");assert.equal(q.user_id,"eq.u");
});
test("existing mark gets exact CAS filter so an earlier mark cannot clobber a later one",()=>{
 const mark="2026-10-10T04:31:42.641Z";
 assert.equal(openTradeCompareAndSetFilter("a","u",mark).last_mark_ts,"eq."+mark);
});
test("single acknowledged row counts as persisted",()=>{
 assert.equal(verifiedPatchAck([{id:"a"}],"a"),true);
 assert.equal(verifiedPatchAck([],"a"),false);
});
test("reject fabricated/wrong acknowledgments",()=>{
 assert.throws(()=>verifiedPatchAck([{id:"b"}],"a"),Error);
 assert.throws(()=>verifiedPatchAck([{id:"a"},{id:"a"}],"a"),Error);
 assert.throws(()=>verifiedPatchAck(null,"a"),TypeError);
});
test("reject malformed compare-and-set inputs",()=>{
 assert.throws(()=>openTradeCompareAndSetFilter("","u",null),TypeError);
 assert.throws(()=>openTradeCompareAndSetFilter("a","u","not-a-date"),RangeError);
});
