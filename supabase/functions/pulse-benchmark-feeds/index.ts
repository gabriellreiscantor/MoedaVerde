import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { decideShadowCopy, MAX_SHADOW_POSITIONS } from "./shadow-entry-gate.mjs";
import { selectProbeWallets, PROBE_WINDOW_MS } from "./probe-rotation.mjs";
import { createReserveTape, appendReserveTick, POST_EXIT_TAIL_MS } from "./reserve-tape.mjs";
import { classifyPumpdevQuote, missingQuoteReasonCounts } from "./quote-diagnostics.mjs";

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
    select: "address,alias,category,stake_multiplier,created_at",
    user_id: `eq.${userId}`,
    enabled: "eq.true",
    category: "in.(B,C)",
    order: "category.asc,created_at.desc",
    limit: "100",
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

async function getOpenShadowMints(userId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const query = new URLSearchParams({
    select: "mint",
    user_id: `eq.${userId}`,
    status: "eq.OPEN",
  });
  const res = await fetch(`${url}/rest/v1/pulse_shadow_trades?${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`SHADOW_OPEN_LOOKUP_HTTP_${res.status}`);
  const rows = await res.json();
  return new Set((Array.isArray(rows) ? rows : []).map((x) => String(x.mint || "")).filter(Boolean));
}

function buildShadowEntry(event: CapturedEvent, stakeMultiplier: number) {
  const vSolRaw = numberOrNull(event.raw.vSolInBondingCurve);
  const vTokensRaw = numberOrNull(event.raw.vTokensInBondingCurve);
  if (classifyPumpdevQuote(event) !== "VALID_RESERVES" || vSolRaw == null || vTokensRaw == null || vSolRaw <= 0 || vTokensRaw <= 0) return null;

  const feeRate = 0.0125;
  const stakeSol = Math.max(0.01, 0.1 * (Number.isFinite(stakeMultiplier) ? stakeMultiplier : 1));
  const effectiveLamports = stakeSol * 1e9 * (1 - feeRate);
  const k = vSolRaw * vTokensRaw;
  const tokensOutRaw = vTokensRaw - k / (vSolRaw + effectiveLamports);
  if (!Number.isFinite(tokensOutRaw) || tokensOutRaw <= 0) return null;

  const entryTokens = tokensOutRaw / 1e6;
  const spotPrice = (vSolRaw / 1e9) / (vTokensRaw / 1e6);
  const simulatedPrice = stakeSol / entryTokens;
  const impactPct = (simulatedPrice / spotPrice - 1) * 100;

  return {
    signal_signature: event.signature,
    wallet: event.wallet,
    mint: event.mint,
    status: "OPEN",
    quote_provider: event.provider,
    quote_method: "pump_curve_reserves_v1",
    shadow_stake_sol: stakeSol,
    entry_event_received_ts: new Date(event.receivedTsMs).toISOString(),
    entry_ts: new Date(event.receivedTsMs).toISOString(),
    entry_delay_ms: 0,
    entry_tokens: entryTokens,
    entry_spot_price_sol: spotPrice,
    entry_simulated_price_sol: simulatedPrice,
    entry_protocol_fee_rate: feeRate,
    entry_protocol_fee_sol: stakeSol * feeRate,
    entry_price_impact_pct: impactPct,
    entry_vsol_raw: vSolRaw,
    entry_vtokens_raw: vTokensRaw,
    cost_model_status: "PARTIAL",
    metadata: {
      shadow_only: true,
      base_shadow_stake_sol: 0.1,
      stake_multiplier: stakeMultiplier,
      token_decimals_assumed: 6,
      quote_state: "post_observed_big_player_trade",
      protocol_fee_source: "pump.fun/docs/fees",
      network_priority_fees_included: false
    }
  };
}


// Same-window SHADOW marks use the unchanged EXIT_V1_EXP rules.
// Prices and P/L are modeled from bonding-curve reserves, never real fills.
const IN_WINDOW_EXIT_RULES = {
  hardStopPct: -8, takeProfitPct: 12, trailingActivationPct: 6,
  trailingGivebackPct: 3, timeStopMs: 20000, timeStopMinNetPct: 2,
};
function markShadowInWindow(position: Record<string, any>, raw: Record<string, unknown>, tsMs: number) {
  if (position.status !== "OPEN") return false;
  const vSol = numberOrNull(raw.vSolInBondingCurve);
  const vTokens = numberOrNull(raw.vTokensInBondingCurve);
  const entryTokens = numberOrNull(position.entry_tokens);
  const stake = numberOrNull(position.shadow_stake_sol);
  const feeRate = numberOrNull(position.entry_protocol_fee_rate);
  if (vSol == null || vTokens == null || entryTokens == null || stake == null || feeRate == null ||
      vSol <= 0 || vTokens <= 0 || entryTokens <= 0 || stake <= 0 ||
      feeRate < 0 || feeRate >= 1) return false;
  const rawTokens = entryTokens * 1e6; // V1 token-decimals assumption
  const nextVSol = (vSol * vTokens) / (vTokens + rawTokens);
  const grossOut = (vSol - nextVSol) / 1e9;
  if (!Number.isFinite(grossOut) || grossOut <= 0) return false;
  const exitFee = grossOut * feeRate;
  const netOut = grossOut - exitFee;
  const netPnl = netOut - stake;
  const pct = 100 * netPnl / stake;
  const prevMfe = numberOrNull(position.max_favorable_excursion_pct);
  const prevMae = numberOrNull(position.max_adverse_excursion_pct);
  const mfe = prevMfe == null ? pct : Math.max(prevMfe, pct);
  const mae = prevMae == null ? pct : Math.min(prevMae, pct);
  const ageMs = Math.max(0, tsMs - Date.parse(String(position.entry_ts)));
  let reason: string | null = null;
  if (pct <= IN_WINDOW_EXIT_RULES.hardStopPct) reason = "HARD_STOP";
  else if (pct >= IN_WINDOW_EXIT_RULES.takeProfitPct) reason = "TAKE_PROFIT";
  else if (mfe >= IN_WINDOW_EXIT_RULES.trailingActivationPct &&
           pct <= mfe - IN_WINDOW_EXIT_RULES.trailingGivebackPct) reason = "TRAILING";
  else if (ageMs >= IN_WINDOW_EXIT_RULES.timeStopMs &&
           pct < IN_WINDOW_EXIT_RULES.timeStopMinNetPct) reason = "TIME_STOP";
  position.max_favorable_excursion_pct = mfe;
  position.max_adverse_excursion_pct = mae;
  position.last_mark_ts = new Date(tsMs).toISOString();
  position.last_mark_net_pnl_pct = pct;
  position.metadata.in_window_exit_marks = (position.metadata.in_window_exit_marks || 0) + 1;
  if (!reason) return true;
  const spot = (vSol / 1e9) / (vTokens / 1e6);
  const avgGrossPrice = grossOut / entryTokens;
  position.status = "CLOSED";
  position.exit_reason = reason;
  position.exit_gross_proceeds_sol = grossOut;
  position.exit_protocol_fee_sol = exitFee;
  position.exit_price_impact_pct = spot > 0 ? Math.max(0, 100 * (1 - avgGrossPrice / spot)) : null;
  position.exit_simulated_price_sol = netOut / entryTokens;
  position.exit_ts = new Date(tsMs).toISOString();
  position.gross_pnl_sol = grossOut - stake;
  position.net_pnl_sol = netPnl;
  position.hold_ms = Math.round(ageMs);
  position.exit_rule_version = "EXIT_V1_EXP";
  position.metadata.exit_observation_method = "same_window_pumpdev_trade_reserves";
  position.metadata.exit_simulated_not_executed = true;
  // Captured from the EXACT tick that triggered the modeled exit;
  // this is NOT an actual exchange fill or executable route quote.
  position.metadata.exit_reserve_snapshot_v1 = {
    observed_ts: new Date(tsMs).toISOString(),
    v_sol_raw: vSol,
    v_tokens_raw: vTokens,
    token_decimals_assumed: 6,
    source: "pumpdev_bonding_curve_trade_event",
    execution_status: "SHADOW_OBSERVED_RESERVES"
  };
  return true;
}

async function persistShadowEntries(userId: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");
  const res = await fetch(`${url}/rest/v1/pulse_shadow_trades?on_conflict=user_id,signal_signature`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(rows.map((row) => ({ user_id: userId, ...row }))),
  });
  if (!res.ok) throw new Error(`SHADOW_ENTRY_PERSIST_HTTP_${res.status}`);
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

  // PumpPortal is benchmark-only: never block valid PumpDev SHADOW
  // observations because the secondary provider is unavailable.
  const pumpPortalKey = Deno.env.get("PUMPPORTAL_API_KEY");

  try {
    const registry = await getProbeWallets(userId);
    // Five anonymous subscription slots total; reserve stream capacity for exits.
    const ANONYMOUS_FEED_SLOTS = 5;
    // 1 B + rotating C where available: reserve >=3 anonymous slots for price tapes.
    // Do not promote C to trade eligibility; speed/inclusion advantage unproven.
    const WALLET_PROBE_SLOTS = 2;
    const selection = selectProbeWallets(registry, Math.floor(Date.now() / PROBE_WINDOW_MS), WALLET_PROBE_SLOTS);
    const probes = selection.selected;
    if (!probes.length) return json({ ok: false, error: "NO_ACTIVE_PULSE_WALLET" }, 409);

    const wallets = probes.map((x) => String(x.address)).filter(Boolean);
    const walletSet = new Set(wallets);
    const categoryByWallet = new Map(probes.map((x) => [String(x.address), String(x.category || "C")]));
    const stakeByWallet = new Map(probes.map((x) => [String(x.address), Number(x.stake_multiplier || 1)]));
    const openShadowMints = await getOpenShadowMints(userId);
    const captured: CapturedEvent[] = [];
    const signalBySignature = new Map<string, Record<string, unknown>>();
    const shadowEntryEventBySignature = new Map<string, CapturedEvent>();
    const inWindowPositions = new Map<string, Record<string, any>>();
    // Raw reserve observations are cold-path evidence, never executable quotes.
    const reserveObservations = new Map<string, Array<{ delay_ms: number; observed_ts: string; v_sol_raw: number; v_tokens_raw: number }>>();
    const reserveTapes = new Map<string, ReturnType<typeof createReserveTape>>();
    const pendingTokenReleases = new Map<string, ReturnType<typeof setTimeout>>();
    const pumpdevSubscriptions = new Set<string>();
    const tokenStreamSkippedMints = new Set<string>();
    const invalidEntryQuotes = new Set<string>();
    const invalidQuoteReasons = new Map<string,string>();
    const MAX_RESERVE_SUBSCRIPTIONS = Math.max(0, ANONYMOUS_FEED_SLOTS - wallets.length);
    let pumpdevSocket: WebSocket | null = null;
    const recordReserve = (signature: string, event: CapturedEvent, raw: Record<string, unknown>) => {
      const sol = numberOrNull(raw.vSolInBondingCurve);
      const tokens = numberOrNull(raw.vTokensInBondingCurve);
      if (sol == null || tokens == null || sol <= 0 || tokens <= 0) return;
      const now=Date.now();
      const delay = Math.max(0, now - event.receivedTsMs);
      const observed_ts = new Date(now).toISOString();
      // Tape can follow post-exit price ticks if a monitored token stream remains.
      const tape=reserveTapes.get(signature)||createReserveTape();
      appendReserveTick(tape,{delay_ms:delay,observed_ts,v_sol_raw:sol,v_tokens_raw:tokens});
      reserveTapes.set(signature,tape);
      // Keep the old 2.2s latency probes unchanged for comparability.
      if (delay > 2200) return;
      const observations = reserveObservations.get(signature) || [];
      if (observations.length >= 64) return;
      observations.push({ delay_ms: delay, observed_ts, v_sol_raw: sol, v_tokens_raw: tokens });
      reserveObservations.set(signature, observations);
    };
    const stageShadowEntry = (event: CapturedEvent) => {
      shadowEntryEventBySignature.set(event.signature, event);
      recordReserve(event.signature, event, event.raw);
      const entry = buildShadowEntry(event, stakeByWallet.get(event.wallet) || 1);
      if (!entry) {
        invalidEntryQuotes.add(event.signature);
        const evidence=classifyPumpdevQuote(event);
        invalidQuoteReasons.set(event.signature,
          evidence==="VALID_RESERVES"?"CURVE_MODEL_REJECTED":evidence);
        return;
      }
      entry.metadata.in_window_exit_monitoring = true;
      inWindowPositions.set(event.signature, entry);
      const pending=pendingTokenReleases.get(event.mint);
      if(pending){clearTimeout(pending);pendingTokenReleases.delete(event.mint);}
      if (pumpdevSubscriptions.has(event.mint)) return;
      if (pumpdevSubscriptions.size >= MAX_RESERVE_SUBSCRIPTIONS ||
          pumpdevSocket?.readyState !== WebSocket.OPEN) {
        tokenStreamSkippedMints.add(event.mint);
        entry.metadata.no_token_stream_reason = "STREAM_CAPACITY_OR_CONNECTION_UNAVAILABLE";
        return;
      }
      try {
        pumpdevSocket.send(JSON.stringify({ method: "subscribeTokenTrade", keys: [event.mint] }));
        pumpdevSubscriptions.add(event.mint);
      } catch {
        tokenStreamSkippedMints.add(event.mint);
        entry.metadata.no_token_stream_reason = "TOKEN_SUBSCRIBE_SEND_FAILED";
      }
    };
    const status = {
      pumpdev: { connected: false, subscribed: false, error: null as string | null },
      pumpportal: { connected: false, subscribed: false, error: null as string | null },
    };
    const sockets: WebSocket[] = [];

    const attach = (provider: "pumpdev" | "pumpportal", endpoint: string) => {
      const ws = new WebSocket(endpoint);
      if (provider === "pumpdev") pumpdevSocket = ws;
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
          // Token stream marks recorded only after our first PASS observation.
          if (provider === "pumpdev" && raw?.mint) {
            const mint = String(raw.mint);
            for (const [signature, original] of shadowEntryEventBySignature) {
              if (original.mint !== mint || receivedTsMs <= original.receivedTsMs) continue;
              const rawSignature = String(raw.signature || raw.txSignature || raw.tx || "");
              // The subscribed account and token feeds can emit the SAME swap.
              // Never mark an entry at its own transaction's preexisting reserves.
              if (rawSignature === signature) continue;
              recordReserve(signature, original, raw);
              const position = inWindowPositions.get(signature);
              if (position && position.status === "OPEN") {
                markShadowInWindow(position, raw, receivedTsMs);
                if (position.status === "CLOSED" && pumpdevSubscriptions.has(mint)) {
                  const anyStillOpen = [...inWindowPositions.values()].some(p => p.mint === mint && p.status === "OPEN");
                  if (!anyStillOpen && !pendingTokenReleases.has(mint)) {
                    // Keep sparse provider ticks briefly AFTER the ORIGINAL exit
                    // to see whether an entry delayed by 50-500ms would exit later.
                    // Slots remain reserved during the tail; never oversubscribe.
                    const timer=setTimeout(()=>{
                      pendingTokenReleases.delete(mint);
                      if([...inWindowPositions.values()].some(p=>p.mint===mint&&p.status==="OPEN"))return;
                      try{
                        if(!pumpdevSocket || pumpdevSocket.readyState!==WebSocket.OPEN)throw new Error("SOCKET_NOT_OPEN");
                        pumpdevSocket.send(JSON.stringify({method:"unsubscribeTokenTrade",keys:[mint]}));
                        pumpdevSubscriptions.delete(mint);
                      }catch{
                        status.pumpdev.error=status.pumpdev.error||"TOKEN_UNSUBSCRIBE_SEND_FAILED";
                      }
                    },POST_EXIT_TAIL_MS);
                    pendingTokenReleases.set(mint,timer);
                  }
                }
              }
            }
          }
          const event = normalize(provider, raw, receivedTsMs);
          if (event && walletSet.has(event.wallet)) {
            captured.push(event);
            if (!signalBySignature.has(event.signature)) {
              const engineStart = performance.now();
              const category = categoryByWallet.get(event.wallet) || "C";
              // Strict SHADOW-only reservation cap (existing OPEN mints + this window).
              // Conservative: closed positions do not release a slot until next window.
              const gate = decideShadowCopy({
                side: event.side,
                category,
                mintAlreadyReserved: openShadowMints.has(event.mint),
                reservedMintCount: openShadowMints.size,
                maxPositions: MAX_SHADOW_POSITIONS,
              });
              const decision = gate.decision;
              const skipReason = gate.skipReason;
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
              if (decision === "PASS") {
                openShadowMints.add(event.mint);
                if (provider === "pumpdev") {
                  stageShadowEntry(event);
                }
              }
            } else {
              const existing = signalBySignature.get(event.signature);
              if (existing?.decision === "PASS" && provider === "pumpdev" && !shadowEntryEventBySignature.has(event.signature)) {
                stageShadowEntry(event);
              }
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
    if (pumpPortalKey) {
      attach("pumpportal", `wss://pumpportal.fun/api/data?api-key=${encodeURIComponent(pumpPortalKey)}`);
    } else {
      status.pumpportal.error = "PUMPPORTAL_API_KEY_MISSING";
    }

    await new Promise((resolve) => setTimeout(resolve, durationMs));
    for(const timer of pendingTokenReleases.values())clearTimeout(timer);
    pendingTokenReleases.clear();
    for (const ws of sockets) {
      try { ws.close(1000, "benchmark-complete"); } catch {}
    }

    await persistEvents(userId, captured);
    await persistSignals(userId, [...signalBySignature.values()]);
    // Cold-path latency valuation: each quote uses its own observed reserve state.
    // No missing tick is fabricated; these are modeled entry quotes, NOT fills.
    const quoteAtReserve = (entry: Record<string, unknown>, vSolRaw: number, vTokensRaw: number) => {
      const stake = Number(entry.shadow_stake_sol);
      const fee = Number(entry.entry_protocol_fee_rate);
      if (![stake, fee, vSolRaw, vTokensRaw].every(Number.isFinite) ||
          stake <= 0 || fee < 0 || fee >= 1 || vSolRaw <= 0 || vTokensRaw <= 0) return null;
      const effectiveLamports = stake * 1e9 * (1 - fee);
      const tokensRaw = vTokensRaw * effectiveLamports / (vSolRaw + effectiveLamports);
      const tokens = tokensRaw / 1e6; // remains an explicit unverified V1 assumption
      if (!Number.isFinite(tokens) || tokens <= 0) return null;
      return { tokens, average_price_sol: stake / tokens };
    };
    const shadowEntries = [...shadowEntryEventBySignature.values()]
      .map((event) => {
        const entry = inWindowPositions.get(event.signature) || buildShadowEntry(event, stakeByWallet.get(event.wallet) || 1);
        if (!entry) return null;
        const observations = reserveObservations.get(event.signature) || [];
        // Sampling is sparse and exchange-tick dependent; missing delays stay missing.
        const delays = [0, 50, 100, 250, 500, 1000, 2000];
        const latencySnapshots = delays.map((target) => {
          const sample = observations.find((point) => point.delay_ms >= target);
          if (!sample || sample.delay_ms > target + 250) {
            return { target_delay_ms: target, status: "MISSING_OBSERVATION", modeled_entry_price_sol: null };
          }
          const modeled = quoteAtReserve(entry, sample.v_sol_raw, sample.v_tokens_raw);
          return modeled
            ? { target_delay_ms: target, ...sample, status: "MODELED_QUOTE_FROM_OBSERVED_RESERVES",
                modeled_entry_tokens: modeled.tokens, modeled_entry_price_sol: modeled.average_price_sol,
                versus_entry_price_pct: 100 * (modeled.average_price_sol / Number(entry.entry_simulated_price_sol) - 1) }
            : { target_delay_ms: target, status: "INVALID_OBSERVED_RESERVES", modeled_entry_price_sol: null };
        });
        return { ...entry, metadata: { ...entry.metadata,
          latency_observation_method: "pumpdev_token_trade_reserves_after_pass_v1",
          latency_not_transaction_execution: true,
          latency_time_origin: "pumpdev_wallet_event_received_ts",
          latency_resolution: "sparse_token_trade_ticks",
          latency_quote_classification: "observed_reserves_modeled_not_executable",
          latency_tokens_decimals_assumed: 6,
          latency_watch_limit: MAX_RESERVE_SUBSCRIPTIONS,
          latency_snapshots: latencySnapshots,
          reserve_tape_v1: {
            ...(reserveTapes.get(event.signature) || createReserveTape()),
            observation_window_ended:true,
            full_future_price_path_available:false,
            unsubscribe_ack_not_verified:true
          },
          network_priority_tip_costs: "UNKNOWN",
          in_window_monitoring_result: entry.status === "CLOSED" ? "CLOSED_IN_WINDOW" :
            Number(entry.metadata.in_window_exit_marks || 0) > 0 ? "OPEN_WITH_MARKS" : "OPEN_NO_MARKS",
          in_window_marks: Number(entry.metadata.in_window_exit_marks || 0) } };
      })
      .filter((row): row is Record<string, unknown> => row != null);
    await persistShadowEntries(userId, shadowEntries);
    const passSignals = [...signalBySignature.values()].filter(row => row.decision === "PASS").length;
    const unquotedPasses = Math.max(0, passSignals - shadowEntries.length);
    const failedReasonCounts = missingQuoteReasonCounts(
      [...signalBySignature.values()].filter(row => row.decision === "PASS"),
      new Set(shadowEntries.map(row=>String(row.signal_signature||""))),
      invalidQuoteReasons,
      new Set(shadowEntryEventBySignature.keys())
    );
    const shadowQuoteQuality = {
      pass_signals: passSignals,
      quoted_entries: shadowEntries.length,
      missing_quote: unquotedPasses,
      missing_quote_reasons: failedReasonCounts,
      rejected_entry_no_valid_reserves: invalidEntryQuotes.size,
      missing_token_stream_count: tokenStreamSkippedMints.size,
      missing_token_stream_mints: [...tokenStreamSkippedMints].slice(0,10),
      max_wallet_streams: WALLET_PROBE_SLOTS,
      max_token_streams: MAX_RESERVE_SUBSCRIPTIONS,
      max_anonymous_subscriptions: ANONYMOUS_FEED_SLOTS,
      reserve_tape_count: reserveTapes.size,
      post_original_exit_tail_ms: POST_EXIT_TAIL_MS,
      reserve_tape_max_ticks: 192,
      note: "A PASS is a decision, not an entry: only quoted entries are actual SHADOW simulations.",
    };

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
    const pumpdevHealthy = status.pumpdev.connected && !status.pumpdev.error;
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
      provider_status: { ...status, monitored_wallets: wallets, shadow_quote_quality: shadowQuoteQuality,
        probe_coverage: selection.counts, probe_rotation_policy: selection.rotation_policy,
        coverage_policy_note:"B_PRIORITY_WITH_ONE_ROTATING_C_AND_MORE_TOKEN_STREAM_CAPACITY" },
    });

    return json({
      ok: pumpdevHealthy,
      mode: "shadow",
      secondary_provider_healthy: status.pumpportal.connected && !status.pumpportal.error,
      benchmark_comparable: bothConnected && matched > 0,
      wallets: probes.map((p) => ({ address: p.address, alias: p.alias || null, category: p.category || null })),
      probe_coverage: selection.counts,
      probe_rotation_policy: selection.rotation_policy,
      anonymous_feed_budget: { max_total: ANONYMOUS_FEED_SLOTS, wallet_keys: wallets.length,
        token_stream_capacity: MAX_RESERVE_SUBSCRIPTIONS, sampled_not_full_market: true },
      duration_ms: durationMs,
      providers: status,
      events: {
        total: captured.length,
        pumpdev: captured.filter((x) => x.provider === "pumpdev").length,
        pumpportal: captured.filter((x) => x.provider === "pumpportal").length,
      },
      shadow_entries_created: shadowEntries.length,
      shadow_quote_quality: shadowQuoteQuality,
      shadow_position_cap: MAX_SHADOW_POSITIONS,
      shadow_reserved_mints_in_window: openShadowMints.size,
      shadow_closed_in_window: shadowEntries.filter(x => x.status === "CLOSED").length,
      shadow_open_after_window: shadowEntries.filter(x => x.status === "OPEN").length,
      shadow_marks_in_window: shadowEntries.reduce((sum,x) => sum + Number((x.metadata as Record<string,unknown>)?.in_window_marks || 0),0),
      comparison: {
        matched_signatures: matched,
        pumpdev_first: pumpdevFirst,
        pumpportal_first: pumpportalFirst,
        ties,
        avg_pumpdev_minus_pumpportal_ms: avgDelta == null ? null : Number(avgDelta.toFixed(3)),
      },
      winner,
      checked_at: new Date().toISOString(),
    }, pumpdevHealthy ? 200 : 502);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "UNKNOWN_ERROR" }, 500);
  }
});
