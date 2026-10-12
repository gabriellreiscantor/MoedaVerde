import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {operationalHomeModel,pulseViewFromHash,pulseNavGroup}
 from "./home-dashboard.mjs";
const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
const css=readFileSync(new URL("./home-dashboard.css",import.meta.url),"utf8");
test("operational home never derives real money or win rate from SHADOW trades",()=>{
 const x=operationalHomeModel({
  wallets:[{address:"abc",alias:"Wallet C",category:"C",enabled:true},
   {address:"blocked",category:"BLOCKED",enabled:true},
   {address:"off",category:"B",enabled:false}],
  shadowTrades:[{net_pnl_sol:500000,status:"CLOSED"}],
  signals:[{decision:"PASS"}],
  pilot:{enabled:true,max_attempts:5,attempts_started:2,windows_verified:1},
  prospectiveTape:{status:"PROSPECTIVE_SPARSE_TAPE_VERIFIED",
   observed_markouts:3,signals:2}
 });
 assert.equal(x.live.tradingEnabled,false);
 assert.equal(x.live.mode,"LIVE_LOCKED");
 for(const field of ["balanceSol","dayPnlSol","totalPnlSol","openPositions","winRatePct"])
  assert.equal(x.live[field],null);
 assert.equal(x.activeWalletCount,1);
 assert.equal(x.wallets[0].category,"C");
 assert.equal(x.pilot.attempted,2);
 assert.equal(x.pilot.verified,1);
 assert.equal(x.tape.marks,3);
 assert.equal(x.sampledShadowTrades,1);
});
test("unknown sources show empty states, never zero P/L or fabricated balance",()=>{
 const x=operationalHomeModel();
 assert.equal(x.live.dayPnlSol,null);
 assert.equal(x.pilot,null);
 assert.equal(x.tape,null);
 assert.equal(x.lastFeedAt,null);
 assert.deepEqual(x.wallets,[]);
});
test("main tabs and subviews route to laboratory without losing the old panels",()=>{
 for(const view of ["home","wallets","shadow","lab","settings","overview","scanner","feed","latency"]){
  assert.equal(pulseViewFromHash("#"+view),view);
  assert.match(html,new RegExp('<section id="'+view+'"'));
 }
 for(const legacy of ["overview","scanner","feed","latency"])
  assert.equal(pulseNavGroup(legacy),"lab");
 assert.equal(pulseViewFromHash("#untrusted"),"home");
 assert.match(html,/id="prospectiveTapeBtn"/);
 assert.match(html,/id="scanWalletsBtn"/);
 assert.match(html,/id="shadowRows"/);
 assert.match(js,/function navigatePulse\(/);
 assert.match(js,/el\("sampleOpenScanner"\)\.onclick=function\(\)\{navigatePulse\("scanner"\);\}/);
});
test("safe INICIAR uses a dialog, never sends on-chain requests",()=>{
 assert.match(html,/class="op-button op-button-primary op-security-open"/);
 assert.match(html,/id="opSecurityDialog"/);
 assert.match(html,/Execução real bloqueada/);
 assert.match(js,/\.showModal\(\)/);
 assert.match(js,/\.from\("pulse_auto_research_pilot"\)/);
 assert.match(js,/function renderOperationalHome\(/);
 assert.match(html,/id="opBenchmarkMobileBtn"/);
 assert.match(js,/el\("opBenchmarkMobileBtn"\)\.onclick=benchmarkFeeds/);
 assert.match(js,/opWalletCount/);
 assert.match(html,/Saldo.*?wallet|SALDO DA WALLET PULSE/i);
 assert.doesNotMatch(js,/op-security-open[\s\S]{0,600}sendTransaction/);
});
test("mobile has real 5-tab bottom navigation, safe area and no global scroll",()=>{
 for(const t of ["home","wallets","shadow","lab","settings"])
  assert.match(html,new RegExp('class="op-nav-link[^"]*op-navigate"[^>]*data-target="'+t+'"'));
 assert.match(css,/\.op-bottomnav\{display:grid/);
 assert.match(css,/env\(safe-area-inset-bottom/);
 assert.match(css,/@media\(max-width:750px\)/);
 assert.match(css,/@media\(max-width:360px\)/);
 assert.match(css,/grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
 assert.match(css,/\.app\{display:block\}/);
 assert.match(html,/home-dashboard\.css\?v=20261010-op-home-v1/);
 assert.match(html,/dashboard\.js\?v=20261012-wallet-ranking-v1/);
});
