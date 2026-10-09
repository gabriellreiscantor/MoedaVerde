import test from "node:test";
import assert from "node:assert/strict";
import { modelRoundTripCosts, latencySensitivity, LATENCY_DELAYS_MS } from "./shadow-sensitivity.mjs";

test("does not double charge the entry protocol fee already included in stake", () => {
  const r = modelRoundTripCosts({ stakeSol: 0.1, exitGrossSol: 0.11, entryProtocolFeeSol: 0.00125,
    exitProtocolFeeSol: 0.001, entryNetworkFeeSol: 0.00001, exitNetworkFeeSol: 0.00001 });
  assert.ok(Math.abs(r.netPnlSol - 0.00898) < 1e-12);
  assert.equal(r.completeness, "SCENARIO_ONLY");
});
test("additional slippage and tips reduce simulated pnl", () => {
  const base = modelRoundTripCosts({ stakeSol: 0.1, exitGrossSol: 0.11 });
  const costly = modelRoundTripCosts({ stakeSol: 0.1, exitGrossSol: 0.11, exitTipSol: 0.001, exitAdditionalSlippageSol: 0.002 });
  assert.ok(Math.abs(base.netPnlSol - costly.netPnlSol - 0.003) < 1e-12);
});
test("missing reserve observations are never fabricated", () => {
  const r = latencySensitivity({ stakeSol: 0.1, snapshots: [{delayMs:0,vSolRaw:30e9,vTokensRaw:1e15}]});
  assert.deepEqual(r.map(x=>x.delayMs), LATENCY_DELAYS_MS);
  assert.equal(r[0].status, "OBSERVED_RESERVE_SCENARIO");
  assert.equal(r[1].status, "MISSING_OBSERVATION");
});
test("rejects invalid inputs", () => {
  assert.throws(()=>modelRoundTripCosts({stakeSol:0.1,exitGrossSol:-1}), RangeError);
  assert.throws(()=>latencySensitivity({stakeSol:0.1, tokenDecimals:99}), RangeError);
});
