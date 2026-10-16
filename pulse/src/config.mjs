function numberEnv(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} inválido`);
  return n;
}

function normalizeWallet(raw, fallbackLatency) {
  if (!raw || typeof raw !== "object") throw new Error("wallet inválida");
  const address = String(raw.address || "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    throw new Error(`endereço Solana inválido: ${address || "(vazio)"}`);
  }
  const category = String(raw.category || "B").toUpperCase();
  if (!["A", "B", "C", "BLOCKED"].includes(category)) {
    throw new Error(`categoria inválida para ${address}`);
  }
  return Object.freeze({
    address,
    alias: String(raw.alias || address.slice(0, 6)),
    category,
    enabled: raw.enabled !== false,
    stakeMultiplier: Number.isFinite(Number(raw.stakeMultiplier)) ? Number(raw.stakeMultiplier) : 1,
    maxCopyLatencyMs: Number.isFinite(Number(raw.maxCopyLatencyMs))
      ? Number(raw.maxCopyLatencyMs)
      : fallbackLatency
  });
}

export function loadConfig(argv = process.argv.slice(2)) {
  const mock = argv.includes("--mock");
  const defaultMaxCopyLatencyMs = numberEnv("PULSE_DEFAULT_MAX_COPY_LATENCY_MS", 1500);
  let walletInput;
  try {
    walletInput = JSON.parse(process.env.PULSE_WALLETS_JSON || "[]");
  } catch {
    throw new Error("PULSE_WALLETS_JSON não é JSON válido");
  }
  if (!Array.isArray(walletInput)) throw new Error("PULSE_WALLETS_JSON precisa ser um array");

  const wallets = walletInput.map((w) => normalizeWallet(w, defaultMaxCopyLatencyMs));
  const walletMap = new Map(wallets.map((w) => [w.address, w]));

  const mode = String(process.env.PULSE_MODE || "shadow").toLowerCase();
  if (mode !== "shadow") {
    throw new Error("Phase 1 aceita somente PULSE_MODE=shadow");
  }

  const provider = String(process.env.PULSE_PROVIDER || "pumpportal").toLowerCase();
  if (!["pumpportal","pumpdev"].includes(provider)) {
    throw new Error("PULSE_PROVIDER inválido; esperado pumpportal ou pumpdev");
  }
  const apiKey = String(process.env.PUMPPORTAL_API_KEY || "").trim();
  if (!mock && provider === "pumpportal" && !apiKey) {
    throw new Error("PUMPPORTAL_API_KEY ausente para provider pumpportal; use --mock para teste offline");
  }
  return Object.freeze({
    mock,
    mode,
    provider,
    pumpPortalApiKey: apiKey,
    pumpDevApiKey: String(process.env.PULSE_PUMPDEV_API_KEY || "").trim(),
    wallets,
    walletMap,
    eventLogPath: String(process.env.PULSE_EVENT_LOG || "./data/pulse-events.jsonl"),
    defaultMaxCopyLatencyMs,
    dedupeTtlMs: numberEnv("PULSE_DEDUPE_TTL_MS", 600000),
    healthIntervalMs: numberEnv("PULSE_HEALTH_INTERVAL_MS", 10000),
    supabaseUrl: String(process.env.PULSE_SUPABASE_URL || "").replace(/\/$/, ""),
    supabaseBackendKey: String(process.env.PULSE_SUPABASE_BACKEND_KEY || ""),
    userId: String(process.env.PULSE_USER_ID || "")
  });
}

