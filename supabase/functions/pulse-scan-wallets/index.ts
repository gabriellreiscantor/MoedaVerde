import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createTokenRotation, DEFAULT_ROTATION } from "./token-rotation.mjs";
import { observedSolBuy } from "./scanner-sol-evidence.mjs";
import { createTradeEventDeduper } from "./trade-event-dedupe.mjs";
import { createSourceTimeAudit } from "./source-time-diagnostics.mjs";
import { createSubscriptionCoverageAudit } from "./subscription-coverage.mjs";
import { assessScanWindow } from "./scan-window-quality.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const WSOL = "So11111111111111111111111111111111111111112";
const MAX_TOKENS = DEFAULT_ROTATION.maxConcurrent; // four trade subscriptions + one new-token stream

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

function n(value: unknown) {
  const x = Number(value);
  return Number.isFinite(x) ? x : null;
}

async function insertScan(userId: string, row: Record<string, unknown>) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const res = await fetch(`${url}/rest/v1/pulse_scans`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=representation",
    },
    body: JSON.stringify([{ user_id: userId, ...row }]),
  });
  if (!res.ok) throw new Error(`SCAN_PERSIST_HTTP_${res.status}`);
  const rows = await res.json();
  return rows?.[0] ?? null;
}

async function insertCandidates(userId: string, scanId: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const payload = rows.map((row) => ({ user_id: userId, scan_id: scanId, ...row }));
  const res = await fetch(`${url}/rest/v1/pulse_wallet_candidates`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`CANDIDATE_PERSIST_HTTP_${res.status}`);
}


async function autoEnrollQualified(userId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");

  const q = new URLSearchParams({
    select: "address",
    user_id: `eq.${userId}`,
    qualification: "eq.READY_FOR_REGISTRY_C",
  });
  const res = await fetch(`${url}/rest/v1/pulse_wallet_candidate_rollup?${q}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`QUALIFIED_LOOKUP_HTTP_${res.status}`);
  const rows = await res.json();
  const addresses = Array.isArray(rows) ? rows.map((x) => String(x.address || "")).filter(Boolean) : [];
  if (!addresses.length) return 0;

  const payload = addresses.map((address) => ({
    user_id: userId,
    address,
    alias: `scanner · ${address.slice(0,4)}…${address.slice(-4)}`,
    category: "C",
    enabled: true,
    stake_multiplier: 1,
    max_copy_latency_ms: 1500,
    notes: "Auto-adicionada pelo scanner após recorrência mínima. Categoria C = somente monitoramento/shadow.",
  }));

  const ins = await fetch(`${url}/rest/v1/pulse_wallets?on_conflict=user_id,address`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "resolution=ignore-duplicates,return=representation",
    },
    body: JSON.stringify(payload),
  });
  if (!ins.ok) throw new Error(`REGISTRY_ENROLL_HTTP_${ins.status}`);
  const inserted = await ins.json();
  return Array.isArray(inserted) ? inserted.length : 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  const userId = decodeUserId(req);
  if (!userId) return json({ ok: false, error: "AUTH_USER_MISSING" }, 401);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch {}

  const requested = Number(body.duration_ms || 30000);
  const durationMs = Math.max(10000, Math.min(30000, Number.isFinite(requested) ? requested : 30000));

  const startedAt = Date.now();
  const rotation = createTokenRotation();
  const creatorByMint = new Map<string, string>();
  const stats = {
    connected: false,
    launch_subscription: false,
    token_subscriptions: 0,
    token_unsubscriptions: 0,
    launches_seen: 0,
    trades_seen: 0,
    trade_messages_received: 0,
    duplicate_trades_skipped: 0,
    unverifiable_trade_identity: 0,
    identity_conflicts: 0,
    dedupe_capacity_errors: 0,
    ignored_creator_trades: 0,
    unverified_sol_buy_quotes: 0,
    control_errors: [] as string[],
  };

  type Candidate = {
    address: string;
    buyCount: number;
    sellCount: number;
    buySolTotal: number;
    maxBuySol: number;
    mints: Set<string>;
    firstSeenMs: number;
    lastSeenMs: number;
  };

  const tradeDeduper=createTradeEventDeduper();
  const sourceTimeAudit=createSourceTimeAudit();
  const subscriptionAudit=createSubscriptionCoverageAudit();
  const candidates = new Map<string, Candidate>();
  let ws: WebSocket | null = null;
  let captureActive=true;
  let connectedAtMs:number|null=null,disconnectedAtMs:number|null=null;

  try {
    await new Promise<void>((resolve) => {
      ws = new WebSocket("wss://pumpdev.io/ws");

      let rotationTimer: number;
      const finishTimer = setTimeout(() => {
        clearInterval(rotationTimer);
        resolve();
      }, durationMs);
      const sendRotation = (change: { subscribe: string[]; unsubscribe: string[] }) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        // Unsubscribe before adding a replacement so the in-flight maximum
        // never intentionally exceeds the anonymous five-token allowance.
        for (const mint of change.unsubscribe) {
          ws.send(JSON.stringify({method:"unsubscribeTokenTrade",keys:[mint]}));
          subscriptionAudit.unrequestToken(mint,Date.now());
          stats.token_unsubscriptions++;
        }
        for (const mint of change.subscribe) {
          ws.send(JSON.stringify({method:"subscribeTokenTrade",keys:[mint]}));
          subscriptionAudit.requestToken(mint,Date.now());
          stats.token_subscriptions++;
        }
      };
      rotationTimer = setInterval(() => {
        if (ws?.readyState === WebSocket.OPEN) {
          try { sendRotation(rotation.rotate(Date.now())); }
          catch { stats.control_errors.push("TOKEN_ROTATION_SEND_FAILED"); }
        }
      }, 400);

      ws.onopen = () => {
        if(!captureActive){try{ws?.close();}catch{}return;}
        if(connectedAtMs===null)connectedAtMs=Date.now();
        stats.connected = true;
        ws?.send(JSON.stringify({ method: "subscribeNewToken" }));
        subscriptionAudit.requestNewToken(Date.now());
        stats.launch_subscription = true;
      };

      ws.onmessage = (message) => {
        if(!captureActive)return;
        const now = Date.now();
        try {
          const raw = JSON.parse(String(message.data));

          if (raw?.type) {
            subscriptionAudit.observeControl(raw);
            if (raw.type === "error") {
              stats.control_errors.push(String(raw.code || raw.message || "PROVIDER_ERROR"));
            }
            return;
          }

          const txType = String(raw?.txType || "").toLowerCase();
          const mint = String(raw?.mint || "").trim();
          const wallet = String(raw?.traderPublicKey || "").trim();

          if (txType === "create") {
            stats.launches_seen++;
            if (mint && wallet) creatorByMint.set(mint, wallet);

            if (mint) sendRotation(rotation.onLaunch(mint, now));
            return;
          }

          if ((txType !== "buy" && txType !== "sell") || !mint || !wallet || !rotation.isActive(mint)) return;

          stats.trade_messages_received++;
          const dedupeResult=tradeDeduper.check(raw);
          if(dedupeResult!=="NEW"){
            if(dedupeResult==="DUPLICATE")stats.duplicate_trades_skipped++;
            else if(dedupeResult==="UNVERIFIABLE")stats.unverifiable_trade_identity++;
            else if(dedupeResult==="CONFLICT")stats.identity_conflicts++;
            else stats.dedupe_capacity_errors++;
            return;
          }
          stats.trades_seen++;
          subscriptionAudit.observeTrade(mint);
          sourceTimeAudit.record(raw,now);

          if (creatorByMint.get(mint) === wallet) {
            stats.ignored_creator_trades++;
            return;
          }

          const solAmount=txType==="buy"?observedSolBuy(raw):null;
          if(txType==="buy"&&solAmount===null)stats.unverified_sol_buy_quotes++;

          const current = candidates.get(wallet) || {
            address: wallet,
            buyCount: 0,
            sellCount: 0,
            buySolTotal: 0,
            maxBuySol: 0,
            mints: new Set<string>(),
            firstSeenMs: now,
            lastSeenMs: now,
          };

          current.lastSeenMs = now;
          current.mints.add(mint);

          if (txType === "buy") {
            current.buyCount++;
            if (solAmount != null && solAmount > 0) {
              current.buySolTotal += solAmount;
              current.maxBuySol = Math.max(current.maxBuySol, solAmount);
            }
          } else {
            current.sellCount++;
          }

          candidates.set(wallet, current);
        } catch {}
      };

      ws.onerror = () => {
        if(!captureActive)return;
        stats.control_errors.push("WEBSOCKET_ERROR");
      };

      ws.onclose = (event) => {
        if(!captureActive)return;
        disconnectedAtMs=Date.now();
        stats.control_errors.push(`CLOSED_${event.code}`);
      };


    });

    const finishedAtMs=Date.now();
    const openAtEnd=ws?.readyState===WebSocket.OPEN;
    captureActive=false;
    const subscriptionCoverage=subscriptionAudit.snapshot(finishedAtMs);
    const scanQuality=assessScanWindow({startedAtMs:startedAt,finishedAtMs,
      durationMs,connectedAtMs,disconnectedAtMs,openAtEnd,controlErrors:[
        ...stats.control_errors,
        ...(stats.unverifiable_trade_identity?["UNVERIFIABLE_EVENT_IDENTITY"]:[]),
        ...(stats.identity_conflicts?["CONFLICTING_EVENT_IDENTITY"]:[]),
        ...(stats.dedupe_capacity_errors?["DEDUPE_CAPACITY_EXCEEDED"]:[]),
        ...(subscriptionCoverage.quota_or_throttle_control_frames?["PROVIDER_QUOTA_OR_THROTTLE_SIGNAL"]:[]),
        ...(subscriptionCoverage.untracked_subscribe_requests?["SUBSCRIPTION_LEDGER_OVERFLOW"]:[])
      ]});

    try { ws?.send(JSON.stringify({ method: "unsubscribeNewToken" })); } catch {}
    for (const mint of rotation.activeMints()) {
      try { ws?.send(JSON.stringify({ method: "unsubscribeTokenTrade", keys: [mint] })); } catch {}
    }
    const discoveryCoverage = rotation.snapshot(Date.now());
    try { ws?.close(1000, "scan-complete"); } catch {}

    const ranked = [...candidates.values()]
      .filter((c) => c.buyCount > 0 && c.maxBuySol >= 0.10)
      .map((c) => {
        const uniqueMints = c.mints.size;
        const score =
          c.buySolTotal * 10 +
          c.maxBuySol * 5 +
          uniqueMints * 2 +
          Math.min(c.buyCount, 10);

        const suggestion =
          (c.maxBuySol >= 2 || (c.buySolTotal >= 3 && c.buyCount >= 2))
            ? "B"
            : "C";

        return {
          address: c.address,
          buy_count: c.buyCount,
          sell_count: c.sellCount,
          buy_sol_total: Number(c.buySolTotal.toFixed(6)),
          max_buy_sol: Number(c.maxBuySol.toFixed(6)),
          unique_mints: uniqueMints,
          activity_score: Number(score.toFixed(3)),
          category_suggestion: suggestion,
          raw_summary: {
            mints: [...c.mints].slice(0, 20),
            first_seen_at: new Date(c.firstSeenMs).toISOString(),
            last_seen_at: new Date(c.lastSeenMs).toISOString(),
            scoring: "buy_sol_total*10 + max_buy_sol*5 + unique_mints*2 + min(buy_count,10)",
          },
        };
      })
      .sort((a, b) => b.activity_score - a.activity_score)
      .slice(0, 20);

    const status = scanQuality.complete ? "complete" : "error";
    const scan = await insertScan(userId, {
      source: "pumpdev",
      mode: "shadow",
      duration_ms: durationMs,
      tokens_watched: discoveryCoverage.unique_tokens_subscribed,
      trades_seen: stats.trades_seen,
      candidate_count: scanQuality.complete ? ranked.length : 0,
      status,
      metadata: {
        ...stats,
        scan_quality:scanQuality,
        timestamp_diagnostics:sourceTimeAudit.snapshot(),
        subscription_coverage:subscriptionCoverage,
        unverified_candidates_observed:scanQuality.complete?0:ranked.length,
        dedupe_scope:"SINGLE_SCAN_RAW_EVENT_RETRANSMISSIONS",
        token_mints: discoveryCoverage.subscribed_mints,
        discovery_coverage: { ...discoveryCoverage,
          max_concurrent_subscriptions: MAX_TOKENS,
          reserves_subscription_for_launches: true,
          subscription_requests_not_provider_acknowledgements: true,
          note: "Sequential subset sampling, not a complete view of all launches or wallet profitability." },
        min_candidate_buy_sol: 0.10,
        excludes_creator_wallet: true,
        volume_requires_explicit_wsol_quote: true,
        started_at: new Date(startedAt).toISOString(),
      },
    });

    if (!scan?.id) throw new Error("SCAN_ID_MISSING");
    if(scanQuality.complete)await insertCandidates(userId, scan.id, ranked);
    const autoEnrolled = scanQuality.complete ? await autoEnrollQualified(userId) : 0;

    return json({
      ok: status === "complete",
      mode: "shadow",
      scan_id: scan.id,
      duration_ms: durationMs,
      tokens_watched: discoveryCoverage.unique_tokens_subscribed,
      discovery_coverage: {
        launches_seen: discoveryCoverage.unique_launches_seen,
        tokens_sampled: discoveryCoverage.unique_tokens_subscribed,
        max_concurrent: MAX_TOKENS,
        rotations: discoveryCoverage.rotations,
        coverage_pct: Number((discoveryCoverage.coverage_ratio_of_seen * 100).toFixed(1)),
        coverage_scope:"OBSERVED_LAUNCHES_SAMPLED_NOT_MARKET_COVERAGE",
        market_coverage_proven:false,
        pending_dropped_or_expired: discoveryCoverage.pending_dropped_or_expired,
      },
      launches_seen: stats.launches_seen,
      trades_seen: stats.trades_seen,
      candidate_count: scanQuality.complete ? ranked.length : 0,
      auto_enrolled_registry_c: autoEnrolled,
      top_candidates: (scanQuality.complete ? ranked.slice(0, 5) : []).map((c) => ({
        address: c.address,
        buy_sol_total: c.buy_sol_total,
        max_buy_sol: c.max_buy_sol,
        buy_count: c.buy_count,
        unique_mints: c.unique_mints,
        activity_score: c.activity_score,
        category_suggestion: c.category_suggestion,
      })),
      provider: {
        connected: stats.connected,
        control_errors: stats.control_errors,
        window_quality:scanQuality,
        timestamp_diagnostics:sourceTimeAudit.snapshot(),
        subscription_coverage:subscriptionCoverage,
      },
      checked_at: new Date().toISOString(),
    }, status === "complete" ? 200 : 502);
  } catch (e) {
    try { ws?.close(); } catch {}
    return json({
      ok: false,
      mode: "shadow",
      error: e instanceof Error ? e.message : "UNKNOWN_ERROR",
    }, 500);
  }
});
