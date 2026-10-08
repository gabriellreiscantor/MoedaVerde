import test from "node:test";
import assert from "node:assert/strict";
import { normalizePumpPortalTrade } from "../src/normalize.mjs";

test("normaliza trade BUY PumpPortal", () => {
  const event = normalizePumpPortalTrade({
    signature: "sig-1",
    mint: "Mint111111111111111111111111111111111111111",
    traderPublicKey: "AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV",
    txType: "buy",
    solAmount: 1.2,
    tokenAmount: 99,
    pool: "pump",
    timestamp: 1791480000000
  }, 1791480000012);

  assert.equal(event.side, "BUY");
  assert.equal(event.signature, "sig-1");
  assert.equal(event.sourceToReceivedMs, 12);
  assert.equal(event.pool, "pump");
});

test("ignora payload sem identidade mínima", () => {
  assert.equal(normalizePumpPortalTrade({ message: "subscribed" }, Date.now()), null);
});
