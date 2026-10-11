import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
const names={
 scanWalletsBtn:"SCANNER 1 · DESCOBRIR WALLETS · 30S",
 prospectiveTapeBtn:"SCANNER 2 · MONITORAR PREÇOS · 70S",
 benchmarkFeedsBtn:"FEED B/C · OBSERVAR 30S",
 targetObserveBtn:"TOP 2 DO SCANNER 1 · OBSERVAR 30S",
 targetSeriesBtn:"TOP 2 DO SCANNER 1 · 3 JANELAS",
 sampleOpenScanner:"ABRIR SCANNER 1 · DESCOBERTA",
};
function literal(s){return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
test("each Pulse action carries one unique explicit label, including reset states",()=>{
 assert.equal(new Set(Object.values(names)).size,Object.values(names).length);
 for(const [id,label] of Object.entries(names)){
  const escaped=literal(label);
  assert.match(html,new RegExp('<button id="'+id+'"[^>]*>'+escaped+'<\\/button>'));
  if(id!=="sampleOpenScanner")assert.ok(js.includes(label),id+" should retain label when idle");
 }
 assert.match(js,/scanWalletsBtn"\)\.onclick=scanWallets/);
 assert.match(js,/prospectiveTapeBtn"\)\.onclick=observeProspectiveTape/);
 assert.match(js,/benchmarkFeedsBtn"\)\.onclick=benchmarkFeeds/);
 assert.match(js,/targetObserveBtn"\)\.onclick=observeTopCandidates/);
 assert.match(js,/targetSeriesBtn"\)\.onclick=startTargetedSeries/);
 assert.match(html,/id="scanner"/);
 assert.match(html,/id="prospectiveTapeCard"/);
});
test("each scanner still invokes its actual distinct Supabase function without real trading",()=>{
 const scan=js.slice(js.indexOf("async function scanWallets(){"));
 const prospective=js.slice(js.indexOf("async function observeProspectiveTape(){"));
 assert.match(scan,/sb\.functions\.invoke\("pulse-scan-wallets"/);
 assert.match(prospective,/sb\.functions\.invoke\("pulse-prospective-tape"/);
 assert.match(prospective,/PROSPECTIVE_OTHER_WALLET_TAPE/);
 assert.match(html,/dashboard\.js\?v=20261010-scanner-button-labels-v1/);
 assert.doesNotMatch(html,/id="scanWalletsBtn"[^>]*>ESCANEAR 30S/);
 assert.doesNotMatch(html,/id="prospectiveTapeBtn"[^>]*>OBSERVAR PREÇOS FUTUROS/);
});
