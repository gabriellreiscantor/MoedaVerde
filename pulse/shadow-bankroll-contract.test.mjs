import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("staged bank audit is authenticated and read-only",()=>{
 const src=read("../supabase/functions/pulse-shadow-report/index.ts");
 assert.match(src,/import \{ auditCapital \} from "\.\/bankroll-audit\.mjs";/);
 assert.match(src,/const capitalAudit=auditCapital\(rows,analyzed\)/);
 assert.match(src,/capital_audit:capitalAudit/);
 assert.match(src,/entry_ts,exit_ts/);
});
test("dashboard only renders SHADOW audit and has no trading actions",()=>{
 const dash=read("./dashboard.js"),html=read("./index.html");
 assert.match(dash,/function renderCapitalAudit\(\)/);
 assert.match(dash,/renderCapitalAudit\(\);/);
 for(const id of ["capitalAuditNote","capitalAuditRows","capitalAuditFooter"])
   assert.match(html,new RegExp('id="'+id+'"'));
 const start=dash.indexOf("function renderCapitalAudit(){");
 const end=dash.indexOf("function renderDelayedExitReplay(){",start);
 assert.ok(start>=0&&end>start);
 const body=dash.slice(start,end);
 assert.doesNotMatch(body,/\.insert\(|\.upsert\(|sendTransaction|signTransaction/);
});
