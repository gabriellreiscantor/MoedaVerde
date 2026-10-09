import test from "node:test";
import assert from "node:assert/strict";
import { decideShadowCopy, MAX_SHADOW_POSITIONS } from "../supabase/functions/pulse-benchmark-feeds/shadow-entry-gate.mjs";

const decide = (overrides = {}) => decideShadowCopy({
  side: "BUY", category: "B", mintAlreadyReserved: false,
  reservedMintCount: 0, ...overrides,
});

test("only eligible B BUY with an available slot receives PASS", () => {
  assert.deepEqual(decide(), {decision:"PASS",skipReason:null});
  assert.equal(MAX_SHADOW_POSITIONS,3);
});

test("third reserved mint fills cap; fourth distinct BUY must SKIP", () => {
  assert.equal(decide({reservedMintCount:2}).decision,"PASS");
  assert.deepEqual(decide({reservedMintCount:3}),
    {decision:"SKIP",skipReason:"MAX_OPEN_SHADOW_POSITIONS"});
  assert.equal(decide({reservedMintCount:9}).decision,"SKIP");
});

test("duplicate mint SKIPs even below cap", () => {
  assert.deepEqual(decide({mintAlreadyReserved:true}),
    {decision:"SKIP",skipReason:"POSITION_ALREADY_OPEN"});
});

test("C wallets remain observation-only regardless of capacity", () => {
  assert.deepEqual(decide({category:"C"}),
    {decision:"SKIP",skipReason:"OBSERVE_ONLY_CATEGORY_C"});
});

test("SELL and unsupported categories cannot receive PASS", () => {
  assert.deepEqual(decide({side:"SELL"}),
    {decision:"SKIP",skipReason:"NOT_BUY"});
  assert.deepEqual(decide({category:"A"}),
    {decision:"SKIP",skipReason:"CATEGORY_NOT_ELIGIBLE"});
});

test("invalid slot counts are refused instead of lifting cap", () => {
  for(const reservedMintCount of [-1,1.2,NaN,Infinity]) {
    assert.throws(()=>decide({reservedMintCount}),RangeError);
  }
  assert.throws(()=>decide({maxPositions:0}),RangeError);
});
