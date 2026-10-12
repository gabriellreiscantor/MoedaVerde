import { diagnoseSourceTime } from "./source-time-diagnostics.mjs";

function first(obj, keys) {
  for (const key of keys) {
    if (obj?.[key] !== undefined && obj?.[key] !== null) return obj[key];
  }
  return undefined;
}

function numeric(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function timestampMs(value) {
  const n = numeric(value);
  if (n == null || n <= 0) return null;
  if (n < 1e12) return Math.round(n * 1000);
  return Math.round(n);
}

export function normalizePumpPortalTrade(raw, receivedWallMs) {
  if (!raw || typeof raw !== "object") return null;

  const signature = String(first(raw, ["signature", "txSignature", "tx", "transactionSignature"]) || "").trim();
  const mint = String(first(raw, ["mint", "token", "tokenAddress", "ca"]) || "").trim();
  const wallet = String(first(raw, ["traderPublicKey", "wallet", "account", "user"]) || "").trim();
  const rawSide = String(first(raw, ["txType", "side", "action", "type"]) || "").toLowerCase();
  const side = rawSide.includes("buy") ? "BUY" : rawSide.includes("sell") ? "SELL" : null;

  if (!signature || !mint || !wallet || !side) return null;

  const sourceTs = timestampMs(first(raw, ["timestamp", "time", "blockTime", "eventTime", "createdAt"]));

  return {
    provider: "pumpportal",
    signature,
    wallet,
    mint,
    side,
    solAmount: numeric(first(raw, ["solAmount", "sol_amount", "amountSol"])),
    tokenAmount: numeric(first(raw, ["tokenAmount", "token_amount", "amountTokens"])),
    pool: first(raw, ["pool", "venue", "market"]) ? String(first(raw, ["pool", "venue", "market"])) : null,
    sourceEventTsMs: sourceTs,
    receivedTsMs: receivedWallMs,
    // Diagnostic only: does not change the legacy latency field or hot-path financial gate.
    // In particular, a legacy-clamped value of 0 is NOT evidence of zero network delay.
    sourceTiming: diagnoseSourceTime(raw, receivedWallMs),
    sourceToReceivedMs: sourceTs == null ? null : Math.max(0, receivedWallMs - sourceTs),
    raw
  };
}

// PumpDev sends the same wallet/txType/mint/signature core event fields used
// above, with additional observed bonding-curve reserves in raw metadata.
export function normalizePumpDevTrade(raw, receivedWallMs) {
  const event = normalizePumpPortalTrade(raw, receivedWallMs);
  return event ? { ...event, provider: "pumpdev" } : null;
}
