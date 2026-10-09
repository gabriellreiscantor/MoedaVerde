// Pulse shadow-only sensitivity laboratory. No signer, RPC submission or live orders.
export const LATENCY_DELAYS_MS = Object.freeze([0, 50, 100, 250, 500, 1000, 2000]);

function finiteNonnegative(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(name + " must be finite and >= 0");
  return value;
}

export function modelRoundTripCosts({
  stakeSol, exitGrossSol, entryProtocolFeeSol = 0, exitProtocolFeeSol = 0,
  entryNetworkFeeSol = 0, exitNetworkFeeSol = 0,
  entryPriorityFeeSol = 0, exitPriorityFeeSol = 0,
  entryTipSol = 0, exitTipSol = 0,
  entryAdditionalSlippageSol = 0, exitAdditionalSlippageSol = 0,
} = {}) {
  for (const [key, value] of Object.entries({
    stakeSol, exitGrossSol, entryProtocolFeeSol, exitProtocolFeeSol,
    entryNetworkFeeSol, exitNetworkFeeSol, entryPriorityFeeSol, exitPriorityFeeSol,
    entryTipSol, exitTipSol, entryAdditionalSlippageSol, exitAdditionalSlippageSol,
  })) finiteNonnegative(value, key);
  if (stakeSol === 0) throw new RangeError("stakeSol must be > 0");
  // stakeSol is total spent on the V1 curve entry and already includes entry
  // protocol fee and price impact: those MUST NOT be subtracted twice.
  const extraCostsSol = entryNetworkFeeSol + exitNetworkFeeSol +
    entryPriorityFeeSol + exitPriorityFeeSol + entryTipSol + exitTipSol +
    entryAdditionalSlippageSol + exitAdditionalSlippageSol;
  const netPnlSol = exitGrossSol - exitProtocolFeeSol - stakeSol - extraCostsSol;
  return {
    grossPnlSol: exitGrossSol - stakeSol,
    netPnlSol,
    netPnlPct: netPnlSol / stakeSol * 100,
    extraCostsSol,
    entryProtocolFeeSol, // informational: included in V1 stake
    exitProtocolFeeSol,
    completeness: "SCENARIO_ONLY",
    warnings: ["Entry protocol fee and entry price impact are included in stakeSol.",
      "These are supplied assumptions, not measured chain fees or executable quotes."]
  };
}

// Every delayed quote needs its own observed reserve snapshot. Never claim
// that repeating the t=0 reserve is a measurement of +500 ms execution.
export function latencySensitivity({ stakeSol, snapshots, tokenDecimals = 6, protocolFeeRate = 0.0125 } = {}) {
  finiteNonnegative(stakeSol, "stakeSol");
  if (stakeSol === 0) throw new RangeError("stakeSol must be > 0");
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 18) throw new RangeError("invalid tokenDecimals");
  if (!Number.isFinite(protocolFeeRate) || protocolFeeRate < 0 || protocolFeeRate >= 1) throw new RangeError("invalid protocolFeeRate");
  const map = new Map((snapshots || []).map(s => [s.delayMs, s]));
  return LATENCY_DELAYS_MS.map(delayMs => {
    const s = map.get(delayMs);
    if (!s) return { delayMs, status: "MISSING_OBSERVATION", entryTokens: null, priceSol: null };
    const sol = finiteNonnegative(s.vSolRaw, "vSolRaw");
    const tok = finiteNonnegative(s.vTokensRaw, "vTokensRaw");
    if (!sol || !tok) return { delayMs, status: "INVALID_RESERVES", entryTokens: null, priceSol: null };
    const lamportsIn = stakeSol * 1e9 * (1 - protocolFeeRate);
    const tokensRaw = tok - (sol * tok) / (sol + lamportsIn);
    const tokens = tokensRaw / 10 ** tokenDecimals;
    if (!Number.isFinite(tokens) || tokens <= 0) return { delayMs, status: "INVALID_QUOTE", entryTokens: null, priceSol: null };
    return { delayMs, status: "OBSERVED_RESERVE_SCENARIO", entryTokens: tokens, priceSol: stakeSol / tokens };
  });
}
