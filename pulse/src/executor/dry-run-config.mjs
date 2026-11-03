// Executor configuration. Only two modes exist: OFF (default) and DRY_RUN.
// DRY_RUN requests quote-only Jupiter prices (no taker => no transaction is
// ever assembled), so nothing can be signed or broadcast from this module.
// There is deliberately no LIVE mode: enabling real orders needs a separate,
// reviewed signer design, not a flag.
export const EXECUTOR_MODES = Object.freeze(["off", "dry_run"]);
export const DEFAULT_SOLANA_RPC_URL = "https://api.mainnet-beta.solana.com";

const DEFAULTS = Object.freeze({
  stakeSol: 0.01,
  maxPriceImpactPct: 3,
  maxRoundtripLossPct: 5,
  maxOpenPositions: 3,
  maxEventAgeMs: 3000,
  maxQuoteAgeMs: 3000,
  quoteIntervalMs: 2000,
  jupiterMinIntervalMs: 1100,
  jupiterTimeoutMs: 2500,
  rpcTimeoutMs: 2500,
  maxHoldMs: 120000,
  priorityFeeLamports: 100000,
  minMarketCapSol: 0,
  sellRouteFailuresToAbandon: 3
});

const LIMITS = Object.freeze({
  stakeSol: [0.001, 0.1],
  maxPriceImpactPct: [0.1, 30],
  maxRoundtripLossPct: [0.5, 50],
  maxOpenPositions: [1, 10],
  maxEventAgeMs: [100, 60000],
  maxQuoteAgeMs: [500, 10000],
  quoteIntervalMs: [500, 60000],
  jupiterMinIntervalMs: [0, 10000],
  jupiterTimeoutMs: [500, 10000],
  rpcTimeoutMs: [500, 10000],
  maxHoldMs: [5000, 3600000],
  priorityFeeLamports: [0, 10000000],
  minMarketCapSol: [0, 1000000],
  sellRouteFailuresToAbandon: [1, 20]
});

const ENV_NAMES = Object.freeze({
  stakeSol: "PULSE_EXECUTOR_STAKE_SOL",
  maxPriceImpactPct: "PULSE_EXECUTOR_MAX_PRICE_IMPACT_PCT",
  maxRoundtripLossPct: "PULSE_EXECUTOR_MAX_ROUNDTRIP_LOSS_PCT",
  maxOpenPositions: "PULSE_EXECUTOR_MAX_OPEN",
  maxEventAgeMs: "PULSE_EXECUTOR_MAX_EVENT_AGE_MS",
  maxQuoteAgeMs: "PULSE_EXECUTOR_MAX_QUOTE_AGE_MS",
  quoteIntervalMs: "PULSE_EXECUTOR_QUOTE_INTERVAL_MS",
  jupiterMinIntervalMs: "PULSE_JUPITER_MIN_INTERVAL_MS",
  jupiterTimeoutMs: "PULSE_JUPITER_TIMEOUT_MS",
  rpcTimeoutMs: "PULSE_SOLANA_RPC_TIMEOUT_MS",
  maxHoldMs: "PULSE_EXECUTOR_MAX_HOLD_MS",
  priorityFeeLamports: "PULSE_EXECUTOR_PRIORITY_FEE_LAMPORTS",
  minMarketCapSol: "PULSE_EXECUTOR_MIN_MARKET_CAP_SOL",
  sellRouteFailuresToAbandon: "PULSE_EXECUTOR_SELL_FAILURES_TO_ABANDON"
});

// Returns {mode, errors, config}. Never echoes credential values.
export function parseExecutorConfig(env = {}, { mock = false, eventLogPath } = {}) {
  const errors = [];
  const rawMode = String(env.PULSE_EXECUTOR_MODE ?? "off").trim().toLowerCase() || "off";
  if (!EXECUTOR_MODES.includes(rawMode)) {
    return { mode: "off", errors: ["EXECUTOR_MODE_UNSUPPORTED"], config: null };
  }
  if (rawMode === "off") return { mode: "off", errors, config: null };
  if (mock) errors.push("EXECUTOR_DRY_RUN_REQUIRES_LIVE_FEED");

  const values = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const raw = env[ENV_NAMES[key]];
    const value = raw == null || String(raw).trim() === "" ? fallback : Number(raw);
    const [min, max] = LIMITS[key];
    if (!Number.isFinite(value) || value < min || value > max) {
      errors.push(`${ENV_NAMES[key]}_INVALID`);
      values[key] = fallback;
    } else values[key] = value;
  }
  for (const key of ["maxOpenPositions", "sellRouteFailuresToAbandon", "priorityFeeLamports"]) {
    if (!Number.isInteger(values[key])) errors.push(`${ENV_NAMES[key]}_INVALID`);
  }

  const jupiterApiKey = String(env.PULSE_JUPITER_API_KEY ?? "").trim();
  if (!jupiterApiKey) errors.push("EXECUTOR_JUPITER_KEY_REQUIRED");

  let rpcUrl = String(env.PULSE_SOLANA_RPC_URL ?? "").trim() || DEFAULT_SOLANA_RPC_URL;
  try {
    const u = new URL(rpcUrl);
    if (u.protocol !== "https:" || u.username || u.password) throw new Error();
  } catch {
    errors.push("PULSE_SOLANA_RPC_URL_INVALID");
    rpcUrl = DEFAULT_SOLANA_RPC_URL;
  }

  const journalPath = String(env.PULSE_DRY_RUN_LOG ?? "").trim() ||
    siblingPath(eventLogPath ?? "./data/pulse-events.jsonl", "pulse-dry-run.jsonl");

  const config = Object.freeze({
    ...values,
    stakeLamports: BigInt(Math.round(values.stakeSol * 1e9)),
    jupiterApiKey,
    rpcUrl,
    journalPath
  });
  return { mode: "dry_run", errors, config };
}

function siblingPath(path, name) {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(0, i + 1) + name : name;
}
