import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("independent read-only pair is available in Results and never sends orders",()=>{
 const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8"),
  html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
 assert.match(js,/pulse-independent-quote/);
 assert.match(js,/populateIndependentMints/);
 assert.match(html,/id="independentRouteBtn"/);
 assert.match(html,/id="independentRouteStake"/);
 assert.match(html,/ETAPA 1\/5/);
 assert.match(html,/id="independentRouteStressRows"/);
 assert.match(js,/THREE_SEQUENTIAL_INDICATIVE_QUOTES/);
 assert.doesNotMatch(js,/Deno\.env\.get\s*\(|["\']x-api-key["\']|sendTransaction\s*\(/);
});
