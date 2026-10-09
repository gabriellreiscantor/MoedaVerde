import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const dash=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
test("login page uses a neutral campaign title, not an unconditionally stale 30-trade goal",()=>{
 assert.doesNotMatch(html,/Coleta supervisionada rumo a 30 trades/);
 assert.match(html,/id="campaignTitle"/);
 assert.match(html,/id="campaignIntro"/);
});
test("campaign counters update automatically from the same authenticated report",()=>{
 assert.match(dash,/await applyCampaignProgressFromReport\(result\.data,userId\)/);
 assert.match(dash,/state\.campaign\.progress=progress/);
 assert.match(dash,/state\.campaign\.replayMode=progress\.targetReached/);
 assert.match(dash,/\.eq\("status","CLOSED"\)/);
 assert.match(dash,/\.eq\("status","OPEN"\)/);
});
test("user sees the right label on reaching 30 auditable trades",()=>{
 assert.match(dash,/INICIAR LOTE DE REPLAY SHADOW/);
 assert.match(dash,/Novos testes: coletar trilhas para o replay/);
 assert.match(dash,/progress\.targetReached/);
});
test("campaign makes the stage-2 audit discoverable and navigable",()=>{
 assert.match(html,/id="campaignViewEvidenceBtn"/);
 assert.match(html,/id="phaseTwoEvidenceCard"/);
 assert.match(dash,/phaseTwoEvidenceCard/);
 assert.match(dash,/scrollIntoView/);
});
test("auth races and failed count do not fake progress",()=>{
 assert.match(dash,/state\.session\?\.user\?\.id!==userId/);
 assert.match(dash,/NÃO FOI POSSÍVEL CONTAR TRADES/);
 assert.match(dash,/state\.campaign\.error="Histórico de campanha indisponível:/);
});
