import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const manual=readFileSync(new URL("../supabase/functions/pulse-exit-window/index.ts",import.meta.url),"utf8");
const engine=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/exit-engine-v2.mjs",import.meta.url),"utf8");
const mirror=readFileSync(new URL("../supabase/functions/pulse-exit-window/exit-engine-v2.mjs",import.meta.url),"utf8");
test("manual exit uses verified Auth before the service-role read/write",()=>{
 assert.match(manual,/await authenticatedUserId\(req\)/);
 assert.match(manual,/\/auth\/v1\/user/);
 assert.doesNotMatch(manual,/decodeUserId\(req\)/);
});
test("max three open positions are never silently truncated",()=>{
 assert.match(manual,/limit: String\(RULES\.maxOpenPositions\+1\)/);
 assert.match(manual,/OPEN_POSITION_CAP_EXCEEDED_REQUIRES_REVIEW/);
});
test("manual does not equate unavailable tick with a stop",()=>{
 assert.match(manual,/positions_without_valid_price_in_window/);
 assert.match(manual,/no_tick_is_not_success_or_stop:true/);
 assert.match(manual,/concurrentStateConflicts\?409/);
 assert.match(manual,/Prefer: "return=representation"/);
});
test("both paths use identical evaluator byte-for-byte",()=>assert.equal(engine,mirror));
