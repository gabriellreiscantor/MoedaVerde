import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RULES = {
  hardStopPct: -8,
  takeProfitPct: 12,
  trailingActivationPct: 6,
  trailingGivebackPct: 3,
  timeStopMs: 20000,
  timeStopMinNetPct: 2,
  maxOpenPositions: 3,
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

function n(value: unknown) {
  const x = Number(value);
  return Number.isFinite(x) ? x : null;
}

async function getOpenTrades(userId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");

  const q = new URLSearchParams({
    select: "id,signal_signature,wallet,mint,status,shadow_stake_sol,entry_ts,entry_tokens,entry_protocol_fee_rate,max_favorable_excursion_pct,max_adverse_excursion_pct,metadata",
    user_id: "eq." + userId,
    status: "eq.OPEN",
    order: "created_at.asc",
    limit: String(RULES.maxOpenPositions),
  });

  const res = await fetch(url + "/rest/v1/pulse_shadow_trades?" + q, {
    headers: { apikey: key, Authorization: "Bearer " + key },
  });
  if (!res.ok) throw new Error("OPEN_TRADES_HTTP_" + res.status);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function patchTrade(userId: string, id: string, patch: Record<string, unknown>) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");

  const q = new URLSearchParams({
    id: "eq." + id,
    user_id: "eq." + userId,
  });

  const res = await fetch(url + "/rest/v1/pulse_shadow_trades?" + q, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: "Bearer " + key,
      Prefer: "return=minimal",
    },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("PATCH_TRADE_HTTP_" + res.status);
}

function mark(position: Record<string, any>, raw: Record<string, unknown>, tsMs: number) {
  const vSol = n(raw.vSolInBondingCurve);
  const vTok = n(raw.vTokensInBondingCurve);
  const entryTokens = n(position.entry_tokens);
  const stake = n(position.shadow_stake_sol);
  const feeRate = n(position.entry_protocol_fee_rate) ?? 0.0125;
  if (vSol == null || vTok == null || entryTokens == null || stake == null) return null;
  if (vSol <= 0 || vTok <= 0 || entryTokens <= 0 || stake <= 0) return null;

  const tokenRaw = entryTokens * 1e6;
  const k = vSol * vTok;
  const nextVSol = k / (vTok + tokenRaw);
  const grossOut = (vSol - nextVSol) / 1e9;
  if (!Number.isFinite(grossOut) || grossOut <= 0) return null;

  const exitFee = grossOut * feeRate;
  const netOut = grossOut - exitFee;
  const grossPnl = grossOut - stake;
  const netPnl = netOut - stake;
  const netPct = netPnl / stake * 100;

  const prevMfe = n(position.max_favorable_excursion_pct);
  const prevMae = n(position.max_adverse_excursion_pct);
  const mfe = prevMfe == null ? netPct : Math.max(prevMfe, netPct);
  const mae = prevMae == null ? netPct : Math.min(prevMae, netPct);

  const entryMs = Date.parse(String(position.entry_ts));
  const ageMs = Number.isFinite(entryMs) ? Math.max(0, tsMs - entryMs) : 0;

  let reason: string | null = null;
  if (netPct <= RULES.hardStopPct) reason = "HARD_STOP";
  else if (netPct >= RULES.takeProfitPct) reason = "TAKE_PROFIT";
  else if (mfe >= RULES.trailingActivationPct && netPct <= mfe - RULES.trailingGivebackPct) reason = "TRAILING";
  else if (ageMs >= RULES.timeStopMs && netPct < RULES.timeStopMinNetPct) reason = "TIME_STOP";

  const spot = (vSol / 1e9) / (vTok / 1e6);
  const grossAvg = grossOut / entryTokens;
  const impactPct = spot > 0 ? Math.max(0, (1 - grossAvg / spot) * 100) : null;

  position.max_favorable_excursion_pct = mfe;
  position.max_adverse_excursion_pct = mae;
  position.last_mark_ts = new Date(tsMs).toISOString();
  position.last_mark_net_pnl_pct = netPct;

  if (reason) {
    position.status = "CLOSED";
    position.exit_reason = reason;
    position.exit_gross_proceeds_sol = grossOut;
    position.exit_protocol_fee_sol = exitFee;
    position.exit_price_impact_pct = impactPct;
    position.exit_simulated_price_sol = netOut / entryTokens;
    position.exit_ts = new Date(tsMs).toISOString();
    position.gross_pnl_sol = grossPnl;
    position.net_pnl_sol = netPnl;
    position.hold_ms = Math.round(ageMs);
    position.exit_rule_version = "EXIT_V1_EXP";
    position.metadata = position.metadata || {};
    position.metadata.exit_reserve_snapshot_v1 = {
      observed_ts: new Date(tsMs).toISOString(),
      v_sol_raw: vSol,
      v_tokens_raw: vTok,
      token_decimals_assumed: 6,
      source: "pumpdev_bonding_curve_trade_event",
      execution_status: "SHADOW_OBSERVED_RESERVES"
    };
  }

  return { netPct, mfe, mae, reason, grossOut, netOut };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok:false, error:"METHOD_NOT_ALLOWED" }, 405);

  const userId = decodeUserId(req);
  if (!userId) return json({ ok:false, error:"AUTH_USER_MISSING" }, 401);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch {}
  const requested = Number(body.duration_ms || 30000);
  const durationMs = Math.max(5000, Math.min(30000, Number.isFinite(requested) ? requested : 30000));

  try {
    const open = await getOpenTrades(userId);
    if (!open.length) {
      return json({ ok:true, mode:"shadow", duration_ms:0, open_before:0, closed:0, marks:0, message:"NO_OPEN_SHADOW_POSITIONS" });
    }

    const byMint = new Map(open.map((x:any) => [String(x.mint), x]));
    const touched = new Set<string>();
    const closed: Record<string, unknown>[] = [];
    let marks = 0;
    let connected = false;
    let providerError: string | null = null;

    await new Promise<void>((resolve) => {
      const ws = new WebSocket("wss://pumpdev.io/ws");
      const timer = setTimeout(() => {
        try { ws.close(1000, "exit-window-complete"); } catch {}
        resolve();
      }, durationMs);

      ws.onopen = () => {
        connected = true;
        ws.send(JSON.stringify({ method:"subscribeTokenTrade", keys:[...byMint.keys()] }));
      };

      ws.onmessage = (message) => {
        const tsMs = Date.now();
        try {
          const raw = JSON.parse(String(message.data));
          if (raw?.type === "error" || raw?.error) {
            providerError = String(raw?.code || raw?.message || raw?.error || "PROVIDER_ERROR");
            return;
          }

          const mint = String(raw?.mint || "").trim();
          const position = byMint.get(mint);
          if (!position || position.status !== "OPEN") return;

          const result = mark(position, raw, tsMs);
          if (!result) return;
          marks++;
          touched.add(String(position.id));

          if (result.reason) {
            closed.push({
              mint,
              reason: result.reason,
              net_pnl_sol: position.net_pnl_sol,
              net_pnl_pct: result.netPct,
              hold_ms: position.hold_ms,
            });
            byMint.delete(mint);
            try { ws.send(JSON.stringify({ method:"unsubscribeTokenTrade", keys:[mint] })); } catch {}
            if (!byMint.size) {
              clearTimeout(timer);
              try { ws.close(1000, "all-positions-closed"); } catch {}
              resolve();
            }
          }
        } catch {}
      };

      ws.onerror = () => { providerError = providerError || "WEBSOCKET_ERROR"; };
      ws.onclose = (event) => {
        if (event.code !== 1000 && !providerError) providerError = "CLOSED_" + event.code;
      };
    });

    for (const position of open) {
      if (!touched.has(String(position.id))) continue;
      const meta = {
        ...(position.metadata || {}),
        exit_rules: {
          hard_stop_pct: RULES.hardStopPct,
          take_profit_pct: RULES.takeProfitPct,
          trailing_activation_pct: RULES.trailingActivationPct,
          trailing_giveback_pct: RULES.trailingGivebackPct,
          time_stop_ms: RULES.timeStopMs,
          time_stop_min_net_pct: RULES.timeStopMinNetPct,
        },
        exit_cost_model: "protocol fee included; network/priority/tips excluded",
      };

      const patch: Record<string, unknown> = {
        status: position.status,
        max_favorable_excursion_pct: position.max_favorable_excursion_pct,
        max_adverse_excursion_pct: position.max_adverse_excursion_pct,
        last_mark_ts: position.last_mark_ts,
        last_mark_net_pnl_pct: position.last_mark_net_pnl_pct,
        metadata: meta,
        updated_at: new Date().toISOString(),
      };

      if (position.status === "CLOSED") {
        Object.assign(patch, {
          exit_reason: position.exit_reason,
          exit_gross_proceeds_sol: position.exit_gross_proceeds_sol,
          exit_protocol_fee_sol: position.exit_protocol_fee_sol,
          exit_price_impact_pct: position.exit_price_impact_pct,
          exit_simulated_price_sol: position.exit_simulated_price_sol,
          exit_ts: position.exit_ts,
          gross_pnl_sol: position.gross_pnl_sol,
          net_pnl_sol: position.net_pnl_sol,
          hold_ms: position.hold_ms,
          exit_rule_version: position.exit_rule_version,
        });
      }
      await patchTrade(userId, String(position.id), patch);
    }

    return json({
      ok: connected && !providerError,
      mode: "shadow",
      rules_version: "EXIT_V1_EXP",
      duration_ms: durationMs,
      open_before: open.length,
      open_after: open.filter((x:any) => x.status === "OPEN").length,
      closed_count: closed.length,
      closed,
      marks,
      provider: { connected, error: providerError },
    }, connected && !providerError ? 200 : 502);
  } catch (e) {
    return json({ ok:false, mode:"shadow", error:e instanceof Error ? e.message : "UNKNOWN_ERROR" }, 500);
  }
});
