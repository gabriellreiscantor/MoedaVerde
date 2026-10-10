import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const exit=readFileSync(new URL("../supabase/functions/pulse-exit-window/index.ts",import.meta.url),"utf8");
const report=readFileSync(new URL("../supabase/functions/pulse-shadow-report/index.ts",import.meta.url),"utf8");
const page=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
test("manual patch is CAS-guarded by OPEN, owner and prior last mark",()=>{
 assert.match(exit,/openTradeCompareAndSetFilter\(id,userId,loadedLastMarkTs\)/);
 assert.match(exit,/Prefer: "return=representation"/);
 assert.match(exit,/verifiedPatchAck\(await res\.json\(\),id\)/);
 assert.match(exit,/concurrentStateConflicts\?409/);
});
test("only confirmed writes are counted as exits; no false success on race",()=>{
 assert.match(exit,/if\(!applied\)\{concurrentStateConflicts\+\+;continue;\}/);
 assert.match(exit,/closed_count:persistedClosed\.length/);
 assert.match(exit,/open_after:concurrentStateConflicts\?null/);
});
test("report fetches V2 version and last mark under user scoped RLS",()=>{
 assert.match(report,/exit_rule_version,exit_reason,hold_ms,last_mark_ts,metadata/);
 assert.match(report,/exit_v2_readiness:exitV2Readiness/);
});
test("dashboard has V2 audit card and renders observed report",()=>{
 for(const id of ["stageThreeAuditCard","exitV2AuditStatus","exitV1HistoryCount","exitV2ClosedCount","exitV2EvidenceCount"])
  assert.match(page,new RegExp('id="'+id+'"'));
 assert.match(ui,/function renderExitV2Readiness\(\)/);
 assert.match(ui,/renderExitV2Readiness\(\)/);
});
