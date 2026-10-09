import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/index.ts", import.meta.url), "utf8");

test("benchmark imports the three-slot entry guard", () => {
  assert.match(source, /import\s*\{\s*decideShadowCopy,\s*MAX_SHADOW_POSITIONS\s*\}\s*from\s*["']\.\/shadow-entry-gate\.mjs["']/);
  assert.match(source, /const gate = decideShadowCopy\(/);
  assert.match(source, /reservedMintCount:\s*openShadowMints\.size/);
  assert.match(source, /openShadowMints\.add\(event\.mint\)/);
});

test("PASS-to-quote completeness is recorded and returned", () => {
  assert.match(source, /const passSignals\s*=/);
  assert.match(source, /const unquotedPasses\s*=/);
  assert.match(source, /shadow_quote_quality: shadowQuoteQuality/);
  assert.match(source, /missing_quote:\s*unquotedPasses/);
  assert.match(source, /shadow_position_cap:\s*MAX_SHADOW_POSITIONS/);
});

test("benchmark remains SHADOW and has no on-chain order submission", () => {
  assert.match(source, /mode:\s*"shadow"/);
  assert.doesNotMatch(source, /sendTransaction\s*\(/);
  assert.doesNotMatch(source, /signTransaction\s*\(/);
});
