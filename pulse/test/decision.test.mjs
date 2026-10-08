import test from "node:test";
import assert from "node:assert/strict";
import { HotDecisionEngine } from "../src/decision.mjs";

const address = "AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV";
const config = {
  dedupeTtlMs: 600000,
  walletMap: new Map([[address, {
    address, enabled: true, category: "A", maxCopyLatencyMs: 100
  }]])
};

function event(overrides = {}) {
  return {
    signature: "sig-x",
    wallet: address,
    mint: "mint",
    side: "BUY",
    sourceToReceivedMs: 10,
    ...overrides
  };
}

test("PASS para BUY fresco de wallet A", () => {
  const engine = new HotDecisionEngine(config);
  const d = engine.decide(event(), process.hrtime.bigint());
  assert.equal(d.decision, "PASS");
  assert.equal(d.reason, null);
  assert.ok(d.receivedToDecisionMs >= 0);
});

test("SKIP para evento atrasado", () => {
  const engine = new HotDecisionEngine(config);
  const d = engine.decide(event({ signature: "late", sourceToReceivedMs: 101 }), process.hrtime.bigint());
  assert.equal(d.decision, "SKIP");
  assert.equal(d.reason, "EVENT_TOO_OLD");
});

test("SKIP para duplicata", () => {
  const engine = new HotDecisionEngine(config);
  engine.decide(event({ signature: "dup" }), process.hrtime.bigint());
  const d = engine.decide(event({ signature: "dup" }), process.hrtime.bigint());
  assert.equal(d.reason, "DUPLICATE");
});
