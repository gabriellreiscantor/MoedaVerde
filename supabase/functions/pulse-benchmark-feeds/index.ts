import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const WSOL = "So11111111111111111111111111111111111111112";

type CapturedEvent = {
  provider: "pumpdev" | "pumpportal";
  signature: string;
  wallet: string;
  mint: string;
  side: "BUY" | "SELL";
  solAmount: number | null;
  tokenAmount: number | null;
  pool: string | null;
  sourceEventTsMs: number | null;
  receivedTsMs: number;
  raw: Record<string, unknown>;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function decodeUserId(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload?.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

function numberOrNull(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function timestampMs(value: unknown) {
  const n = numberOrNull(value);
  if (n == null || n <= 0) return null;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

function normalize(provider: "pumpdev" | "pumpportal", raw: Record<string, unknown>, receivedTsMs: number): CapturedEvent | null {
  const signature = String(raw.signature || raw.txSignature || raw.tx || raw.transactionSignature || "").trim();
  const mint = String(raw.mint || raw.token || raw.tokenAddress || raw.ca || "").trim();
  const wallet = String(raw.traderPublicKey || raw.wallet || raw.account || raw.user || "").trim();
  const sideText = String(raw.txType || raw.side || raw.action || "").toLowerCase();
  const side = sideText.includes("buy") ? "BUY" : sideText.includes("sell") ? "SELL" : null;
  if (!signature || !mint || !wallet || !side) return null;

  let solAmount = numberOrNull(raw.solAmount ?? raw.sol_amount ?? raw.amountSol);
  if (solAmount == null && String(raw.quoteMint || "") === WSOL) solAmount = numberOrNull(raw.quoteAmount);

  const poolRaw = raw.pool ?? raw.canonicalPool ?? raw.venue ?? raw.market ?? raw.source ?? raw.bondingCurveKey;
  return {
    provider,
    signature,
    wallet,
    mint,
    side,
    solAmount,
    tokenAmount: numberOrNull(raw.tokenAmount ?? raw.token_amount ?? raw.amountTokens),
    pool: poolRaw == null ? null : String(poolRaw),
    sourceEventTsMs: timestampMs(raw.timestamp ?? raw.time ?? raw.blockTime ?? raw.eventTime ?? raw.createdAt),
    receivedTsMs,
    raw,
  };
}

async function getProbeWallets(userId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const query = new URLSearchParams({
    select: "address,alias,category,created_at",
    user_id: `eq.${userId}`,
    enabled: "eq.true",
    category: "in.(B,C)",
    order: "category.asc,created_at.desc",
    limit: "5",
  });
  const res = await fetch(`${url}/rest/v1/pulse_wallets?${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`WALLET_LOOKUP_HTTP_${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function persistEvents(userId: string, events: CapturedEvent[]) {
  if (!events.length) return;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const rows = events.map((event) => ({
    user_id: userId,
    provider: event.provider,
    signature: event.signature,
    wallet: event.wallet,
    mint: event.mint,
    side: event.side,
    sol_amount: event.solAmount,
    token_amount: event.tokenAmount,
    pool: event.pool,
    source_event_ts: event.sourceEventTsMs ? new Date(event.sourceEventTsMs).toISOString() : null,
    received_ts: new Date(event.receivedTsMs).toISOString(),
    source_to_received_ms: event.sourceEventTsMs == null ? null : Math.max(0, event.receivedTsMs - event.sourceEventTsMs),
    raw_metadata: event.raw,
  }));
  const res = await fetch(`${url}/rest/v1/pulse_events`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`EVENT_PERSIST_HTTP_${res.status}`);
}


async function persistSignals(userId: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const res = await fetch(`${url}/rest/v1/pulse_signals`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(rows.map((row) => ({ user_id: userId, ...row }))),
  });
  if (!res.ok) throw new Error(`SIGNAL_PERSIST_HTTP_${res.status}`);
}

async function persistBenchmark(userId: string, row: Record<string, unknown>) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const res = await fetch(`${url}/rest/v1/pulse_feed_benchmarks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=minimal",
    },
    body: JSON.stringify([{ user_id: userId, ...row }]),
  });
  if (!res.ok) throw new Error(`BENCHMARK_PERSIST_HTTP_${res.status}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  const userId = decodeUserId(req);
  if (!userId) return json({ ok: false, error: "AUTH_USER_MISSING" }, 401);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch {}
  const requested = Number(body.duration_ms || 20000);
  const durationMs = Math.max(5000, Math.min(30000, Number.isFinite(requested) ? requested : 20000));

  const pumpPortalKey = Deno.env.get("PUMPPORTAL_API_KEY");
  if (!pumpPortalKey) return json({ ok: false, error: "PUMPPORTAL_API_KEY_MISSING" }, 500);

  try {
    const probes = await getProbeWallets(userId);
    if (!probes.length) return json({ ok: false, error: "NO_ACTIVE_PULSE_WALLET" }, 409);

    const wallets = probes.map((x) => String(x.address)).filter(Boolean);
    const walletSet = new Set(wallets);
    const categoryByWallet = new Map(probes.map((x) => [String(x.address), String(x.category || "C")]));
    const captured: CapturedEvent[] = [];
    const signalBySignature = new Map<string, Record<string, unknown>>();
    const status = {
      pumpdev: { connected: false, subscribed: false, error: null as string | null },
      pumpportal: { connected: false, subscribed: false, error: null as string | null },
    };
    const sockets: WebSocket[] = [];

    const attach = (provider: "pumpdev" | "pumpportal", endpoint: string) => {
      const ws = new WebSocket(endpoint);
      sockets.push(ws);
      ws.onopen = () => {
        status[provider].connected = true;
        ws.send(JSON.stringify({ method: "subscribeAccountTrade", keys: wallets }));
        status[provider].subscribed = true;
      };
      ws.onmessage = (message) => {
        const receivedTsMs = Date.now();
        try {
          const raw = JSON.parse(String(message.data));
          if (raw?.type === "error") {
            status[provider].error = String(raw.code || raw.message || "PROVIDER_ERROR");
            return;
          }
          if (raw?.error) {
            status[provider].error = String(raw.error);
            return;
          }
          const event = normalize(provider, raw, receivedTsMs);
          if (event && walletSet.has(event.wallet)) {
            captured.push(event);
            if (!signalBySignature.has(event.signature)) {
              const engineStart = performance.now();
              const category = categoryByWallet.get(event.wallet) || "C";
              const decision = event.side === "BUY" && category === "B" ? "PASS" : "SKIP";
              const skipReason = event.side !== "BUY" ? "NOT_BUY" : category === "C" ? "OBSERVE_ONLY_CATEGORY_C" : null;
              const decisionTsMs = Date.now();
              signalBySignature.set(event.signature, {
                signature: event.signature,
                wallet: event.wallet,
                mint: event.mint,
                decision,
                skip_reason: skipReason,
                wallet_category: category,
                received_to_decision_ms: Math.max(0, decisionTsMs - receivedTsMs),
                engine_only_ms: Math.max(0, performance.now() - engineStart),
                decision_ts: new Date(decisionTsMs).toISOString(),
                config_snapshot: { mode: "shadow", provider_first_seen: provider }
              });
            }
          }
        } catch {}
      };
      ws.onerror = () => { status[provider].error = status[provider].error || "WEBSOCKET_ERROR"; };
      ws.onclose = (event) => {
        if (event.code !== 1000 && !status[provider].error) status[provider].error = `CLOSED_${event.code}`;
      };
    };

    attach("pumpdev", "wss://pumpdev.io/ws");
    attach("pumpportal", `wss://pumpportal.fun/api/data?api-key=${encodeURIComponent(pumpPortalKey)}`);

    await new Promise((resolve) => setTimeout(resolve, durationMs));
    for (const ws of sockets) {
      try { ws.close(1000, "benchmark-complete"); } catch {}
    }

    await persistEvents(userId, captured);
    await persistSignals(userId, [...signalBySignature.values()]);

    const pairs = new Map<string, { pumpdev?: number; pumpportal?: number }>();
    for (const event of captured) {
      const row = pairs.get(event.signature) || {};
      row[event.provider] = event.receivedTsMs;
      pairs.set(event.signature, row);
    }

    let matched = 0, pumpdevFirst = 0, pumpportalFirst = 0, ties = 0;
    const deltas: number[] = [];
    for (const pair of pairs.values()) {
      if (pair.pumpdev == null || pair.pumpportal == null) continue;
      matched++;
      const delta = pair.pumpdev - pair.pumpportal;
      deltas.push(delta);
      if (delta < 0) pumpdevFirst++;
      else if (delta > 0) pumpportalFirst++;
      else ties++;
    }
    const avgDelta = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : null;
    const bothConnected = status.pumpdev.connected && status.pumpportal.connected;
    const winner =
      !bothConnected ? "connection_error" :
      matched === 0 ? "no_sample" :
      pumpdevFirst > pumpportalFirst ? "pumpdev" :
      pumpportalFirst > pumpdevFirst ? "pumpportal" : "tie";

    await persistBenchmark(userId, {
      probe_wallet: wallets[0],
      duration_ms: durationMs,
      pumpdev_connected: status.pumpdev.connected,
      pumpportal_connected: status.pumpportal.connected,
      pumpdev_events: captured.filter((x) => x.provider === "pumpdev").length,
      pumpportal_events: captured.filter((x) => x.provider === "pumpportal").length,
      matched_signatures: matched,
      pumpdev_first: pumpdevFirst,
      pumpportal_first: pumpportalFirst,
      ties,
      avg_pumpdev_minus_pumpportal_ms: avgDelta == null ? null : Number(avgDelta.toFixed(3)),
      winner,
      provider_status: { ...status, monitored_wallets: wallets },
    });

    return json({
      ok: bothConnected,
      mode: "shadow",
      wallets: probes.map((p) => ({ address: p.address, alias: p.alias || null, category: p.category || null })),
      duration_ms: durationMs,
      providers: status,
      events: {
        total: captured.length,
        pumpdev: captured.filter((x) => x.provider === "pumpdev").length,
        pumpportal: captured.filter((x) => x.provider === "pumpportal").length,
      },
      comparison: {
        matched_signatures: matched,
        pumpdev_first: pumpdevFirst,
        pumpportal_first: pumpportalFirst,
        ties,
        avg_pumpdev_minus_pumpportal_ms: avgDelta == null ? null : Number(avgDelta.toFixed(3)),
      },
      winner,
      checked_at: new Date().toISOString(),
    }, bothConnected ? 200 : 502);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "UNKNOWN_ERROR" }, 500);
  }
});
