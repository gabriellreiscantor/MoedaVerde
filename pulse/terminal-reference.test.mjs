import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pulseObservedActivity,operationalHomeModel} from "./home-dashboard.mjs";

const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const css=readFileSync(new URL("./terminal-reference.css",import.meta.url),"utf8");
const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");

test("reference desktop has a compact chart-first terminal and bottom three data cards",()=>{
 for(const id of ["home","opActivityChart","opActivityArea","opActivityGlow","opActivityLine",
  "opChartEmpty","opEventBubble","opBubbleCount","opHomeActivity","opHomePlayers",
  "opPilotProgress","opPilotState","opTapeMarks","opTapeMeta","opWalletCount",
  "opMobileEvents","opSampleEvents","opFeedWhen"])
  assert.match(html,new RegExp('id="'+id+'"'),"missing real data field "+id);
 assert.match(html,/ref-home-top/);
 assert.match(html,/ref-aside-panel/);
 assert.match(html,/ref-bottom-grid/);
 assert.match(html,/ref-small-feature/);
 assert.match(html,/ref-events-card/);
 assert.match(html,/ref-watchlist-card/);
 assert.match(html,/SOLANA/);
 assert.match(css,/--ref-lime:#bdff50/);
 assert.match(html,/fonts.googleapis.com/);
 assert.match(html,/family=Inter/);
 assert.match(html,/terminal-reference\.css\?v=20261012-wallet-ranking-v1/);
});
test("mobile reflows main chart first with 3 top stats, usable 5-tab nav and safe-area",()=>{
 assert.match(css,/@media\(max-width:750px\)/);
 assert.match(css,/\.ref-mobile-metrics\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(css,/\.ref-chart-container\{height:225px/);
 assert.match(html,/class="ref-icon-button ref-mobile-menu op-navigate"/);
 assert.match(html,/class="ref-mobile-start op-button op-button-primary op-security-open"/);
 assert.match(css,/\.ref-mobile-start\{display:block/);
 assert.match(css,/\.ref-toolbar\{padding:0 2px 11px;margin-bottom:11px;display:grid/);
 assert.match(css,/\.ref-home-top\{display:flex;flex-direction:column/);
 assert.match(css,/\.ref-bottom-grid\{display:grid;grid-template-columns:1fr 1fr/);
 assert.match(html,/class="op-bottomnav"/);
 assert.match(js,/function navigatePulse\(/);
 assert.match(html,/id="opSecurityDialog"/);
 assert.match(html,/id="scanWalletsBtn"/);
 assert.match(html,/id="prospectiveTapeBtn"/);
});
test("activity chart derives actual event buckets, never fake assets or account PnL",()=>{
 const start=Date.parse("2026-10-10T08:00:00Z");
 const events=Array.from({length:50},(_,i)=>({received_ts:new Date(start+i*2000).toISOString()}));
 const x=pulseObservedActivity(events);
 assert.ok(x);
 assert.equal(x.totalEvents,50);
 assert.equal(x.sampleSize,50);
 assert.equal(x.points.length,17);
 assert.equal(x.points.reduce((sum,p)=>sum+p.count,0),50);
 assert.match(x.path,/^M \d/);
 assert.match(x.area,/ Z$/);
 assert.equal(x.lastAt,events[49].received_ts);
 assert.equal(pulseObservedActivity([]),null);
 assert.equal(pulseObservedActivity([events[0]]),null);
 assert.equal(pulseObservedActivity(Array.from({length:5},()=>events[0])),null);
 assert.equal(pulseObservedActivity([{received_ts:"<script>"},events[0]]),null);
 const home=operationalHomeModel({shadowTrades:[{net_pnl_sol:99999999}]});
 assert.equal(home.live.totalPnlSol,null);
 assert.equal(home.live.balanceSol,null);
 assert.match(js,/pulseObservedActivity\(state\.events\)/);
 assert.match(html,/EVENTOS \/ SHADOW/);
 assert.match(html,/não representa preço nem rentabilidade/);
});
test("no interactive real-money trade, security dialog and former lab remain protected",()=>{
 assert.match(html,/class="op-button op-button-primary op-security-open"/);
 assert.match(js,/\.showModal\(\)/);
 assert.match(html,/LIVE.*?BLOQUEADO/);
 assert.match(html,/id="opBenchmarkMobileBtn"/);
 assert.match(html,/id="targetSeriesBtn"/);
 assert.match(html,/id="exitWindowBtn"/);
 assert.doesNotMatch(js,/async function renderOperationalHome\([\s\S]*?sendTransaction/);
 assert.doesNotMatch(html,/>\$4,999\.95</);
 assert.doesNotMatch(html,/>\+20%</);
});

test("manual refresh updates the authenticated observations without placing trades",()=>{
 assert.match(html,/id="opRefreshBtn"/);
 assert.match(html,/aria-label="Atualizar dados do Pulse"/);
 assert.ok(js.includes('el("opRefreshBtn").onclick=function(){pulseToast("Consultando dados do Pulse…");refresh(true);};')); 
});

test("bounded discovery scanner status displays authenticated server truth",()=>{
 assert.match(html,/id="opDiscoveryProgress"/);
 assert.match(html,/id="opDiscoveryState"/);
 assert.match(html,/id="opDiscoveryLabState"/);
 assert.match(html,/nenhuma carteira é promovida por esse coletor/);
 assert.match(js,/\.from\("pulse_auto_discovery_pilot"\)/);
 assert.match(js,/state\.opDiscoveryError/);
});
