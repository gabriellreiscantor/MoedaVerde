import test from "node:test";
import assert from "node:assert/strict";
import { modelRoundTripCosts, latencySensitivity, LATENCY_DELAYS_MS, delayedEntryPnlScenarios } from "./shadow-sensitivity.mjs";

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

test("delayed entry PnL uses observed modeled tokens and states approximation", () => {
  const r = delayedEntryPnlScenarios({stakeSol: 0.1, originalEntryTokens: 1000,
    exitGrossSol: 0.12, exitProtocolFeeSol: 0.0015,
    latencySnapshots: [{target_delay_ms: 50, status: "MODELED_QUOTE_FROM_OBSERVED_RESERVES",
      modeled_entry_tokens: 900}]});
  assert.equal(r[0].status, "MISSING_VALID_OBSERVATION");
  assert.equal(r[0].approximateNetPnlSol, null);
  assert.equal(r[1].status, "PROPORTIONAL_EXIT_APPROXIMATION");
  assert.ok(Math.abs(r[1].approximateNetPnlSol - 0.00665) < 1e-12);
  assert.equal(r[1].estimatedWithFullCosts, false);
  assert.equal(r[1].additionalCostsIncluded, false);
});
test("cost assumptions reduce delayed-entry pnl, not historical trade", () => {
  const inputs = {stakeSol: 0.1, originalEntryTokens: 1000, exitGrossSol: 0.12,
    latencySnapshots: [{target_delay_ms: 0, status: "MODELED_QUOTE_FROM_OBSERVED_RESERVES",
      modeled_entry_tokens: 1000}]};
  const a = delayedEntryPnlScenarios(inputs)[0];
  const b = delayedEntryPnlScenarios({...inputs, additionalRoundTripCostsSol: 0.002})[0];
  assert.ok(Math.abs(a.approximateNetPnlSol - b.approximateNetPnlSol - 0.002) < 1e-12);
  assert.equal(b.additionalCostsIncluded, true);
  assert.throws(() => delayedEntryPnlScenarios({...inputs, additionalRoundTripCostsSol: -1}), RangeError);
});
