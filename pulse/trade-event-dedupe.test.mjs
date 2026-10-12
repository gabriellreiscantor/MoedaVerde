import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createTradeEventDeduper} from "../supabase/functions/pulse-scan-auto/trade-event-dedupe.mjs";

const trade = (o={}) => ({signature:"tx_1",traderPublicKey:"wallet_A",mint:"mint_A",txType:"buy",solAmount:1,tokenAmount:100,...o});

test("same delivered event twice is counted once even with reordered JSON keys",()=>{
 const d=createTradeEventDeduper(); const a=trade({eventIndex:0});
 assert.equal(d.check(a),"NEW");
 assert.equal(d.check(Object.fromEntries(Object.entries(a).reverse())),"DUPLICATE");
 assert.equal(d.size(),1);
});
test("same signature preserves multiple legitimate indexed event components",()=>{
 const d=createTradeEventDeduper();
 assert.equal(d.check(trade({eventIndex:0})),"NEW");
 assert.equal(d.check(trade({eventIndex:1})),"NEW");
 assert.equal(d.check(trade({eventIndex:1})),"DUPLICATE");
 assert.equal(d.size(),2);
});
test("without event index, exact duplicates collapse but different payloads survive",()=>{
 const d=createTradeEventDeduper();
 assert.equal(d.check(trade()),"NEW");
 assert.equal(d.check(trade()),"DUPLICATE");
 assert.equal(d.check(trade({bondingCurveKey:"different_leg"})),"NEW");
 assert.equal(d.size(),2);
});
test("index reused with conflicting content is flagged, not silently added",()=>{
 const d=createTradeEventDeduper();
 assert.equal(d.check(trade({logIndex:5,solAmount:1})),"NEW");
 assert.equal(d.check(trade({logIndex:5,solAmount:2})),"CONFLICT");
 assert.equal(d.size(),1);
});
test("missing signature and memory saturation fail closed",()=>{
 const d=createTradeEventDeduper({maxEvents:1});
 assert.equal(d.check(trade({signature:""})),"UNVERIFIABLE");
 assert.equal(d.check(trade()),"NEW");
 assert.equal(d.check(trade()),"DUPLICATE");
 assert.equal(d.check(trade({signature:"tx_2"})),"CAPACITY_EXCEEDED");
 assert.equal(d.size(),1);
});
test("independent edge bundles keep dedupe algorithm identical",()=>{
 const auto=readFileSync(new URL("../supabase/functions/pulse-scan-auto/trade-event-dedupe.mjs",import.meta.url),"utf8");
 const manual=readFileSync(new URL("../supabase/functions/pulse-scan-wallets/trade-event-dedupe.mjs",import.meta.url),"utf8");
 assert.equal(manual,auto);
});
test("manual and automatic scan-quality helpers remain identical",()=>{
 const auto=readFileSync(new URL("../supabase/functions/pulse-scan-auto/scan-window-quality.mjs",import.meta.url),"utf8");
 const manual=readFileSync(new URL("../supabase/functions/pulse-scan-wallets/scan-window-quality.mjs",import.meta.url),"utf8");
 assert.equal(manual,auto);
});
test("both scanners place duplicate suppression ahead of trade aggregation",()=>{
 for(const dir of ["pulse-scan-auto","pulse-scan-wallets"]){
  const src=readFileSync(new URL(`../supabase/functions/${dir}/index.ts`,import.meta.url),"utf8");
  const gate=src.indexOf("const dedupeResult=tradeDeduper.check(raw);");
  const aggregation=src.indexOf("stats.trades_seen++;");
  assert.ok(gate>=0 && aggregation>gate,`${dir}: dedupe must precede aggregation`);
  assert.match(src,/identity_conflicts/);
  assert.match(src,/duplicate_trades_skipped/);
  assert.match(src,/unverifiable_trade_identity/);
  assert.match(src,/if\(scanQuality.complete\)await insertCandidates\(userId, scan.id, ranked\);/);
 }
});
