// Scheduled SHADOW-only scanner. No wallet enrollments, no real orders.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createTokenRotation, DEFAULT_ROTATION } from "./token-rotation.mjs";
import { observedSolBuy } from "./scanner-sol-evidence.mjs";
import { createTradeEventDeduper } from "./trade-event-dedupe.mjs";
import { createSourceTimeAudit } from "./source-time-diagnostics.mjs";
import { createSubscriptionCoverageAudit } from "./subscription-coverage.mjs";
import { assessScanWindow } from "./scan-window-quality.mjs";
import { createScanTape } from "./scanner-tape.mjs";
import { persistCapturedEvents } from "./event-persistence.mjs";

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


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  // No browser-user JWT is accepted. This endpoint requires the scheduled
  // server token and an atomic, rate-limited, service-only research lease.
  const token=req.headers.get("x-pulse-auto-token")||"";
  if(!/^[0-9a-f]{64}$/.test(token))return json({ok:false,error:"CRON_TOKEN_REQUIRED"},401);
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!service)return json({ok:false,error:"SERVER_ENV_MISSING"},503);
  const headers={apikey:service,Authorization:"Bearer "+service};
  const verifier=await fetch(url+"/rest/v1/pulse_auto_scheduler_auth?select=sha256_hex&id=eq.cron&limit=1",{headers});
  if(!verifier.ok)return json({ok:false,error:"CRON_AUTH_UNAVAILABLE"},503);
  const rows=await verifier.json();
  if(!Array.isArray(rows)||rows.length!==1)return json({ok:false,error:"CRON_AUTH_INVALID"},503);
  const dig=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
  const hex=Array.from(new Uint8Array(dig)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const known=String(rows[0].sha256_hex||"");
  let same=hex.length===64&&known.length===64?1:0;
  for(let i=0;i<64;i++)same&=hex.charCodeAt(i)===known.charCodeAt(i)?1:0;
  if(!same)return json({ok:false,error:"CRON_TOKEN_INVALID"},401);
  let body:Record<string,unknown>={};
  try{const data=await req.json();if(data&&typeof data==="object"&&!Array.isArray(data))body=data;}catch{}
  if(body.mode!=="PULSE_AUTO_DISCOVERY")return json({ok:false,error:"RESEARCH_MODE_REQUIRED"},400);
  const granted=await fetch(url+"/rest/v1/rpc/pulse_discovery_acquire_pilot",{
    method:"POST",headers:{...headers,"Content-Type":"application/json"},body:"{}"
  });
  if(!granted.ok)return json({ok:false,error:"LEASE_ACQUIRE_HTTP_"+granted.status},503);
  const leases=await granted.json();
  if(!Array.isArray(leases))return json({ok:false,error:"LEASE_INVALID"},503);
  if(!leases.length)return json({ok:true,skipped:"DISCOVERY_PILOT_NOT_DUE_OR_COMPLETE",real_orders:false,automatic_promotion:false});
  if(leases.length!==1||!leases[0].run_user_id||!leases[0].run_lease_id)
    return json({ok:false,error:"LEASE_INVALID"},503);
  const {run_user_id:userId,run_lease_id:leaseId,run_attempt:attempt}=leases[0];
  const durationMs=30000;
  let verified=false,outcome="UNKNOWN",scanId:string|null=null,candidateCount=0,tradesSeen=0;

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
  const scannerTape=createScanTape();
  const sourceTimeAudit=createSourceTimeAudit();
  const subscriptionAudit=createSubscriptionCoverageAudit();
  const candidates = new Map<string, Candidate>();
  let ws: WebSocket | null = null;
  let captureActive=true; // Freeze source counts before asynchronous persistence.
  let connectedAtMs:number|null=null, disconnectedAtMs:number|null=null;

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

          scannerTape.receive(raw,now);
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

    const tape=scannerTape.snapshot();
    const storedTape=await persistCapturedEvents({userId,url,key:service,events:tape.events});
    if(storedTape.missing_event_count!==0||
       storedTape.verified_event_count!==storedTape.unique_event_count)
      throw new Error("SCANNER_TAPE_PERSISTENCE_UNVERIFIED");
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
        scanner_sample_scope:tape.report,
        scanner_tape_persistence:storedTape,
        timestamp_diagnostics:sourceTimeAudit.snapshot(),
        subscription_coverage:subscriptionCoverage,
        dedupe_scope:"SINGLE_SCAN_RAW_EVENT_RETRANSMISSIONS",
        unverified_candidates_observed:scanQuality.complete?0:ranked.length,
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
        automatic_discovery:true,auto_discovery_attempt:Number(attempt),automatic_promotion:false,real_orders:false,
      },
    });

    if (!scan?.id) throw new Error("SCAN_ID_MISSING");
    if(scanQuality.complete)await insertCandidates(userId, scan.id, ranked);
    scanId=String(scan.id);candidateCount=scanQuality.complete?ranked.length:0;tradesSeen=stats.trades_seen;
    verified=scanQuality.complete;
    outcome=verified?"VERIFIED_DISCOVERY":"INCOMPLETE_DISCOVERY";
    const autoEnrolled = 0;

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
      scanner_sample_scope:tape.report,
      scanner_tape_persistence:storedTape,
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
    outcome=e instanceof Error?e.message.slice(0,110):"UNKNOWN_ERROR";
    return json({ok:false,mode:"shadow",error:outcome},500);
  } finally {
    try{
      const result=await fetch(url+"/rest/v1/rpc/pulse_discovery_finish_pilot",{
        method:"POST",headers:{...headers,"Content-Type":"application/json"},
        body:JSON.stringify({p_user_id:userId,p_lease_id:leaseId,
          p_verified:verified,p_result:outcome,p_scan_id:scanId,
          p_candidates:candidateCount,p_trades:tradesSeen})
      });
      if(!result.ok)console.error("DISCOVERY_FINISH_HTTP_"+result.status);
    }catch(e){console.error("DISCOVERY_FINISH_UNAVAILABLE");}
  }
});
