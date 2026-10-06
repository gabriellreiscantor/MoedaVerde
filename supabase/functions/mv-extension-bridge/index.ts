import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function cleanInstallId(value: unknown) {
  const id = String(value ?? "").trim();
  if (id.length < 8 || id.length > 128) throw new Error("install_id inválido");
  return id;
}
function cleanToken(value: unknown) {
  const token = String(value ?? "").trim();
  if (token.length < 32 || token.length > 256) throw new Error("bridge_token inválido");
  return token;
}
function cleanKey(value: unknown, fallback: string) {
  const key = String(value ?? fallback).trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,64}$/.test(key)) throw new Error("chave de plataforma/página inválida");
  return key;
}
function objectOrEmpty(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function isoOrNull(value: unknown): string | null {
  const d = new Date(String(value ?? ""));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
function oppositeDirection(direction: string): string {
  return direction === "BUY" ? "SELL" : direction === "SELL" ? "BUY" : "FLAT";
}
function commandIdFromEventId(value: unknown): string {
  const raw = String(value ?? "");
  return raw.startsWith("agent-demo:") ? raw.slice("agent-demo:".length) : "";
}
async function currentOpenDemoTrade(supabase: any, installId: string, statusRow: Record<string, any>) {
  const incoming = objectOrEmpty(objectOrEmpty(statusRow.metadata).openTrade);
  const incomingId = String(incoming.id ?? "").trim();
  if (incomingId) {
    return {
      commandId: incomingId,
      symbol: String(incoming.symbol ?? "").trim(),
      direction: String(incoming.direction ?? "").trim().toUpperCase(),
      beforeBalance: finiteNumber(incoming.beforeBalance),
      openedAt: isoOrNull(incoming.openedAt),
      expirySeconds: Math.max(1, Math.min(3600, Math.round(finiteNumber(incoming.expirySeconds) ?? 300))),
      source: "agent_status"
    };
  }

  const { data: row } = await supabase
    .from("lab_demo_actions")
    .select("client_event_id,symbol,direction,before_balance,opened_at,expires_at,metadata")
    .eq("install_id", installId)
    .is("settled_at", null)
    .order("opened_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!row) return null;
  const openedAt = isoOrNull(row.opened_at);
  const expiresAt = isoOrNull(row.expires_at);
  if (!openedAt || !expiresAt) return null;
  const expirySeconds = Math.max(1, Math.round((new Date(expiresAt).getTime() - new Date(openedAt).getTime()) / 1000));
  return {
    commandId: String(objectOrEmpty(row.metadata).command_id ?? commandIdFromEventId(row.client_event_id)).trim(),
    symbol: String(row.symbol ?? "").trim(),
    direction: String(row.direction ?? "").trim().toUpperCase(),
    beforeBalance: finiteNumber(row.before_balance),
    openedAt,
    expirySeconds,
    source: "server_recovery"
  };
}
async function reconcileDemoTrade(
  supabase: any,
  installation: { install_id: string; user_id: string; platform: string; active: boolean },
  installId: string,
  statusRow: Record<string, any>
) {
  const trade = await currentOpenDemoTrade(supabase, installId, statusRow);
  if (!trade?.commandId || !trade.openedAt) return { settled: false, result: null, trade: null };

  const commandId = trade.commandId;
  const beforeBalance = finiteNumber(trade.beforeBalance);
  const currentBalance = finiteNumber(statusRow.balance);
  const openedAt = trade.openedAt;
  const expirySeconds = trade.expirySeconds;
  const openedMs = new Date(openedAt).getTime();
  const expiresMs = openedMs + expirySeconds * 1000;
  const expiresAt = new Date(expiresMs).toISOString();
  const now = new Date();
  const nowMs = now.getTime();
  const clientEventId = `agent-demo:${commandId}`;

  const { data: command } = await supabase
    .from("mv_commands")
    .select("id,symbol,direction,confidence_score,payload,created_at")
    .eq("id", commandId)
    .eq("install_id", installId)
    .maybeSingle();

  const symbol = String(trade.symbol || command?.symbol || statusRow.current_symbol || "").trim().slice(0, 32);
  const direction = String(trade.direction || command?.direction || "").trim().toUpperCase();
  if (!symbol || !["BUY", "SELL"].includes(direction)) {
    return { settled: false, result: null, trade: null };
  }

  const { data: existing } = await supabase
    .from("lab_demo_actions")
    .select("id,client_event_id,stake,before_balance,after_balance,pnl,result,opened_at,expires_at,settled_at,metadata")
    .eq("client_event_id", clientEventId)
    .maybeSingle();

  const inferredStake =
    beforeBalance !== null &&
    currentBalance !== null &&
    beforeBalance - currentBalance > 0.005 &&
    nowMs < expiresMs
      ? Number((beforeBalance - currentBalance).toFixed(4))
      : null;

  const baseMetadata = {
    ...objectOrEmpty(existing?.metadata),
    source: "mv_bridge_settlement_v2",
    command_id: commandId,
    command_payload: objectOrEmpty(command?.payload),
    expiry_seconds: expirySeconds,
    settlement_method: "demo_balance_reconciliation",
    recovered_from: trade.source
  };

  if (!existing) {
    const { error: openError } = await supabase.from("lab_demo_actions").insert({
      client_event_id: clientEventId,
      install_id: installId,
      symbol,
      direction,
      confidence_score: finiteNumber(command?.confidence_score),
      stake: inferredStake,
      before_balance: beforeBalance,
      after_balance: null,
      pnl: null,
      result: null,
      opened_at: openedAt,
      expires_at: expiresAt,
      settled_at: null,
      metadata: { ...baseMetadata, status: "OPEN" }
    });
    if (openError) throw openError;
  } else if (existing.stake == null && inferredStake !== null && !existing.settled_at) {
    await supabase.from("lab_demo_actions")
      .update({ stake: inferredStake, metadata: { ...baseMetadata, status: "OPEN" } })
      .eq("id", existing.id);
  }

  const settlementGraceMs = 20000;
  if (nowMs < expiresMs + settlementGraceMs || beforeBalance === null || currentBalance === null) {
    return {
      settled: false,
      result: null,
      trade: { commandId, symbol, direction, openedAt, expiresAt, beforeBalance }
    };
  }

  const { data: latest } = await supabase
    .from("lab_demo_actions")
    .select("id,stake,settled_at,metadata")
    .eq("client_event_id", clientEventId)
    .maybeSingle();

  if (latest?.settled_at) {
    const { data: done } = await supabase
      .from("lab_demo_actions")
      .select("result,pnl,after_balance,settled_at")
      .eq("id", latest.id)
      .maybeSingle();
    return {
      settled: true,
      result: done?.result ?? null,
      trade: { commandId, symbol, direction, openedAt, expiresAt, beforeBalance, afterBalance: finiteNumber(done?.after_balance), pnl: finiteNumber(done?.pnl), settledAt: done?.settled_at }
    };
  }

  const pnl = Number((currentBalance - beforeBalance).toFixed(4));
  const tolerance = 0.005;
  const result = pnl > tolerance ? "WIN" : pnl < -tolerance ? "LOSS" : "DRAW";
  const settledAt = now.toISOString();
  const finalMetadata = {
    ...baseMetadata,
    status: "SETTLED",
    display_result: result,
    settlement_grace_seconds: settlementGraceMs / 1000
  };

  const { error: settleError } = await supabase
    .from("lab_demo_actions")
    .update({
      after_balance: currentBalance,
      pnl,
      result,
      settled_at: settledAt,
      metadata: finalMetadata
    })
    .eq("id", latest.id);
  if (settleError) throw settleError;

  const commandPayload = objectOrEmpty(command?.payload);
  const source = String(commandPayload.source ?? "");
  const modelKey = String(commandPayload.model ?? "").trim();
  if (["moedaverde_web", "moedaverde_operate"].includes(source) && modelKey && command?.created_at) {
    const createdMs = new Date(command.created_at).getTime();
    if (Number.isFinite(createdMs)) {
      const lower = new Date(createdMs - 120000).toISOString();
      const upper = new Date(createdMs + 15000).toISOString();
      const { data: prediction } = await supabase
        .from("lab_predictions")
        .select("client_event_id,symbol,model_key,direction,entry_price,predicted_at")
        .eq("install_id", installId)
        .eq("symbol", symbol)
        .eq("model_key", modelKey)
        .eq("direction", direction)
        .gte("predicted_at", lower)
        .lte("predicted_at", upper)
        .order("predicted_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (prediction?.client_event_id) {
        const outcomeDirection = result === "WIN" ? direction : result === "LOSS" ? oppositeDirection(direction) : "FLAT";
        const outcomeEventId = `agent-outcome:${commandId}:${prediction.client_event_id}`;
        const { error: outcomeError } = await supabase.from("lab_prediction_outcomes").upsert({
          client_event_id: outcomeEventId,
          install_id: installId,
          prediction_client_event_id: prediction.client_event_id,
          symbol,
          model_key: prediction.model_key,
          predicted_direction: prediction.direction,
          outcome_direction: outcomeDirection,
          entry_price: finiteNumber(prediction.entry_price),
          outcome_price: null,
          is_correct: result === "WIN" ? true : result === "LOSS" ? false : null,
          resolved_at: settledAt
        }, { onConflict: "client_event_id" });
        if (outcomeError) throw outcomeError;
      }
    }
  }

  await supabase.from("mv_extension_events").insert({
    user_id: installation.user_id,
    install_id: installId,
    event_type: "demo_settlement",
    step: "settled",
    ok: true,
    message: `${symbol} ${direction} → ${result} (${pnl >= 0 ? "+" : ""}${pnl})`,
    details: {
      command_id: commandId,
      symbol,
      direction,
      result,
      pnl,
      before_balance: beforeBalance,
      after_balance: currentBalance,
      opened_at: openedAt,
      expires_at: expiresAt,
      settled_at: settledAt
    },
    extension_version: String(statusRow.extension_version ?? "").slice(0, 40)
  });

  return {
    settled: true,
    result,
    trade: { commandId, symbol, direction, openedAt, expiresAt, pnl, beforeBalance, afterBalance: currentBalance, settledAt }
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const body = await req.json();
    const action = String(body?.action ?? "");
    const installId = cleanInstallId(body?.install_id);

    const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const secretKey = secretKeys["default"];
    if (!secretKey) throw new Error("SUPABASE secret key indisponível");

    const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", secretKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    if (action === "revoke") {
      const authHeader = req.headers.get("authorization") ?? "";
      const userJwt = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
      if (!userJwt) return json({ error: "missing_user_token" }, 401);

      const { data: userData, error: userError } = await supabase.auth.getUser(userJwt);
      if (userError || !userData?.user) return json({ error: "invalid_user_token" }, 401);

      const userId = userData.user.id;
      const { data: owned } = await supabase
        .from("mv_installations")
        .select("install_id,user_id,platform")
        .eq("install_id", installId)
        .maybeSingle();

      if (!owned || owned.user_id !== userId) return json({ error: "installation_not_found" }, 404);
      if (owned.platform === "cloud") return json({ error: "cannot_revoke_cloud_engine" }, 400);

      const { error: deleteError } = await supabase
        .from("mv_installations")
        .delete()
        .eq("install_id", installId)
        .eq("user_id", userId);
      if (deleteError) throw deleteError;

      await supabase.from("mv_bridge_credentials").delete().eq("install_id", installId);

      return json({ ok: true, revoked: true, install_id: installId });
    }

    const token = cleanToken(body?.bridge_token);
    const tokenHash = await sha256(token);

    if (action === "register") {
      const { data: existing, error: readError } = await supabase
        .from("mv_bridge_credentials")
        .select("install_id, token_hash")
        .eq("install_id", installId)
        .maybeSingle();
      if (readError) throw readError;
      if (existing && existing.token_hash !== tokenHash) return json({ error: "bridge_token_mismatch" }, 403);

      const { error: upsertError } = await supabase.from("mv_bridge_credentials").upsert({
        install_id: installId,
        token_hash: tokenHash,
        last_seen_at: new Date().toISOString()
      }, { onConflict: "install_id" });
      if (upsertError) throw upsertError;

      const { data: installation } = await supabase
        .from("mv_installations")
        .select("install_id, platform, active")
        .eq("install_id", installId)
        .maybeSingle();

      return json({ ok: true, claimed: installation?.active === true, platform: installation?.platform ?? null });
    }

    const { data: credential, error: credentialError } = await supabase
      .from("mv_bridge_credentials")
      .select("install_id, token_hash")
      .eq("install_id", installId)
      .maybeSingle();
    if (credentialError) throw credentialError;
    if (!credential || credential.token_hash !== tokenHash) return json({ error: "unauthorized_bridge" }, 401);

    await supabase.from("mv_bridge_credentials")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("install_id", installId);

    if (action === "update_manifest") {
      const channel = cleanKey(body?.channel, "stable");
      const updatePlatform = cleanKey(body?.update_platform, "windows-x64");
      if (!["stable", "beta"].includes(channel)) return json({ error: "invalid_update_channel" }, 400);
      if (updatePlatform !== "windows-x64") return json({ error: "unsupported_update_platform" }, 400);

      const { data: release, error: releaseError } = await supabase
        .from("mv_agent_releases")
        .select("version,channel,platform,download_url,sha256,size_bytes,notes,mandatory,published_at")
        .eq("channel", channel)
        .eq("platform", updatePlatform)
        .eq("active", true)
        .order("published_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (releaseError) throw releaseError;

      return json({
        ok: true,
        current_version: body?.current_version ? String(body.current_version).slice(0, 40) : null,
        release: release ?? null
      });
    }

    if (action === "demo_open") {
      const { data: installation } = await supabase
        .from("mv_installations")
        .select("install_id,user_id,platform,active")
        .eq("install_id", installId)
        .maybeSingle();
      if (!installation || installation.active !== true) return json({ error: "installation_not_active" }, 409);

      const { data: liveStatus } = await supabase
        .from("mv_extension_status")
        .select("is_demo,expiry_minutes,updated_at")
        .eq("install_id", installId)
        .maybeSingle();
      if (!liveStatus?.is_demo || Number(liveStatus?.expiry_minutes) !== 5) {
        return json({ error: "demo_5m_not_confirmed" }, 409);
      }

      const commandId = String(body?.command_id ?? "").trim();
      const symbol = String(body?.symbol ?? "").trim().slice(0, 32);
      const direction = String(body?.direction ?? "").trim().toUpperCase();
      const beforeBalance = finiteNumber(body?.before_balance);
      const openedAt = isoOrNull(body?.opened_at) ?? new Date().toISOString();
      const expirySeconds = Math.max(1, Math.min(3600, Math.round(finiteNumber(body?.expiry_seconds) ?? 300)));
      const expiresAt = new Date(new Date(openedAt).getTime() + expirySeconds * 1000).toISOString();
      if (!commandId || !symbol || !["BUY", "SELL"].includes(direction) || beforeBalance === null) {
        return json({ error: "invalid_demo_open_payload" }, 400);
      }

      const { data: command } = await supabase
        .from("mv_commands")
        .select("confidence_score,payload")
        .eq("id", commandId)
        .eq("install_id", installId)
        .maybeSingle();

      const { error: openError } = await supabase.from("lab_demo_actions").upsert({
        client_event_id: `agent-demo:${commandId}`,
        install_id: installId,
        symbol,
        direction,
        confidence_score: finiteNumber(command?.confidence_score),
        before_balance: beforeBalance,
        opened_at: openedAt,
        expires_at: expiresAt,
        metadata: {
          source: "mv_bridge_demo_open_v1",
          status: "OPEN",
          command_id: commandId,
          command_payload: objectOrEmpty(command?.payload),
          expiry_seconds: expirySeconds
        }
      }, { onConflict: "client_event_id" });
      if (openError) throw openError;

      return json({ ok: true, recorded: true, expires_at: expiresAt });
    }

    if (action === "kronos_result") {
      const { data: installation } = await supabase
        .from("mv_installations")
        .select("install_id,user_id,active")
        .eq("install_id", installId)
        .maybeSingle();
      if (!installation || installation.active !== true) {
        return json({ error: "installation_not_active" }, 409);
      }

      const commandId = String(body?.command_id ?? "").trim();
      if (!commandId) return json({ error: "missing_command_id" }, 400);

      const { data: command, error: commandError } = await supabase
        .from("mv_commands")
        .select("id,command_type,symbol,payload,created_at")
        .eq("id", commandId)
        .eq("install_id", installId)
        .maybeSingle();
      if (commandError) throw commandError;
      if (!command || command.command_type !== "KRONOS_PREDICT") {
        return json({ error: "invalid_kronos_command" }, 409);
      }

      const payload = objectOrEmpty(command.payload);
      if (payload.source !== "kronos_shadow" || payload.shadow_only !== true) {
        return json({ error: "kronos_shadow_only" }, 409);
      }

      const result = objectOrEmpty(body?.result);
      const direction = String(result.direction ?? "").toUpperCase();
      if (!["BUY", "SELL"].includes(direction)) return json({ error: "invalid_kronos_direction" }, 400);

      const symbol = String(command.symbol ?? payload.symbol ?? "").trim().slice(0, 32);
      const entryPrice = finiteNumber(payload.entry_price);
      const rawConfidence = finiteNumber(result.confidence);
      const confidence = rawConfidence === null ? 0.5 : Math.max(0.5, Math.min(0.85, rawConfidence));
      const predictedAt = isoOrNull(payload.predicted_at) ?? isoOrNull(command.created_at) ?? new Date().toISOString();
      const expiresAt = isoOrNull(payload.expires_at) ?? new Date(new Date(predictedAt).getTime() + 300000).toISOString();
      const buyScore = direction === "BUY" ? confidence * 100 : (1 - confidence) * 100;
      const sellScore = 100 - buyScore;
      if (!symbol || entryPrice === null) return json({ error: "invalid_kronos_payload" }, 400);

      const reasons = [{
        type: "kronos_shadow",
        shadow_only: true,
        model_id: String(result.model_id ?? "NeoQuasar/Kronos-small").slice(0, 120),
        model_revision: String(result.model_revision ?? "").slice(0, 80),
        tokenizer_revision: String(result.tokenizer_revision ?? "").slice(0, 80),
        vote_ratio: finiteNumber(result.vote_ratio),
        sample_paths: finiteNumber(result.sample_paths),
        final_close: finiteNumber(result.final_close),
        final_return: finiteNumber(result.final_return),
        path_min: finiteNumber(result.path_min),
        path_max: finiteNumber(result.path_max),
        forecast_closes: Array.isArray(result.forecast_closes)
          ? result.forecast_closes.slice(0, 30).map((x: unknown) => finiteNumber(x)).filter((x: number | null) => x !== null)
          : [],
        horizon_minutes: finiteNumber(result.horizon_minutes) ?? 5,
        context_bars: finiteNumber(result.context_bars)
      }];

      const { error: predictionError } = await supabase.from("lab_predictions").upsert({
        client_event_id: `agent-kronos:${commandId}`,
        install_id: installId,
        snapshot_client_event_id: payload.snapshot_client_event_id ? String(payload.snapshot_client_event_id).slice(0, 160) : null,
        symbol,
        model_key: "kronos_small",
        model_slot: "shadow",
        direction,
        confidence_score: confidence,
        buy_score: buyScore,
        sell_score: sellScore,
        calibrated_probability: null,
        regime: payload.regime ? String(payload.regime).slice(0, 80) : null,
        reasons,
        entry_price: entryPrice,
        predicted_at: predictedAt,
        expires_at: expiresAt
      }, { onConflict: "client_event_id" });
      if (predictionError) throw predictionError;

      return json({
        ok: true,
        recorded: true,
        model_key: "kronos_small",
        shadow_only: true,
        predicted_at: predictedAt,
        expires_at: expiresAt
      });
    }

    if (action === "telemetry") {
      const { data: installation } = await supabase
        .from("mv_installations")
        .select("install_id,user_id,active")
        .eq("install_id", installId)
        .maybeSingle();

      const eventType = String(body?.event_type ?? "extension_event").slice(0, 80);
      const step = body?.step ? String(body.step).slice(0, 80) : null;
      const message = body?.message ? String(body.message).slice(0, 500) : null;
      const extensionVersion = body?.extension_version ? String(body.extension_version).slice(0, 40) : null;
      const details = objectOrEmpty(body?.details);

      const { error: eventError } = await supabase.from("mv_extension_events").insert({
        user_id: installation?.user_id ?? null,
        install_id: installId,
        event_type: eventType,
        step,
        ok: body?.ok === true ? true : body?.ok === false ? false : null,
        message,
        details,
        extension_version: extensionVersion
      });
      if (eventError) throw eventError;

      console.log(JSON.stringify({
        kind: "mv_extension_event",
        install_id: installId,
        claimed: !!installation,
        active: installation?.active === true,
        event_type: eventType,
        step,
        ok: body?.ok ?? null,
        message
      }));

      return json({ ok: true, logged: true, claimed: !!installation, active: installation?.active === true });
    }

    if (action === "claim") {
      const authHeader = req.headers.get("authorization") ?? "";
      const userJwt = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
      if (!userJwt) return json({ error: "missing_user_token" }, 401);

      const { data: userData, error: userError } = await supabase.auth.getUser(userJwt);
      if (userError || !userData?.user) return json({ error: "invalid_user_token" }, 401);

      const userId = userData.user.id;
      const platformKey = cleanKey(body?.platform_key, "hezilex");
      const { data: platform } = await supabase
        .from("mv_platform_registry")
        .select("platform_key,status")
        .eq("platform_key", platformKey)
        .maybeSingle();
      if (!platform || platform.status === "disabled") return json({ error: "unsupported_platform" }, 400);

      const { data: claimedBy } = await supabase
        .from("mv_installations")
        .select("user_id")
        .eq("install_id", installId)
        .maybeSingle();
      if (claimedBy?.user_id && claimedBy.user_id !== userId) return json({ error: "installation_already_claimed" }, 409);

      await supabase.from("mv_installations")
        .update({ active: false })
        .eq("user_id", userId)
        .eq("platform", platformKey)
        .neq("install_id", installId);

      const { error: claimError } = await supabase.from("mv_installations").upsert({
        install_id: installId,
        user_id: userId,
        label: String(body?.label ?? (platformKey === "hezilex" ? "Hezilex Chrome" : "MoedaVerde")).slice(0, 120),
        platform: platformKey,
        active: true,
        claimed_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString()
      }, { onConflict: "install_id" });
      if (claimError) throw claimError;

      return json({ ok: true, claimed: true, install_id: installId, platform: platformKey, previous_installations_deactivated: true });
    }

    if (action === "sync") {
      const { data: installation } = await supabase
        .from("mv_installations")
        .select("install_id,user_id,platform,active")
        .eq("install_id", installId)
        .maybeSingle();

      if (!installation || installation.active !== true) {
        return json({ ok: true, claimed: false, commands: [], settings: null, calibration: null });
      }

      await supabase.from("mv_installations")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("install_id", installId);

      const platformKey = cleanKey(installation.platform, "hezilex");
      const incomingCalibration = body?.calibration;
      const pageKey = cleanKey(incomingCalibration?.page_key ?? body?.page_key, "traderoom");
      const profileKey = cleanKey(incomingCalibration?.profile_key, "default");

      if (incomingCalibration) {
        const selectors = objectOrEmpty(incomingCalibration.selectors);
        const assetAliases = objectOrEmpty(incomingCalibration.asset_aliases);
        const metadata = objectOrEmpty(incomingCalibration.metadata);
        if (Object.keys(selectors).length) {
          const { data: existingCalibration } = await supabase
            .from("mv_platform_calibrations")
            .select("id,revision,selectors,asset_aliases,metadata")
            .eq("user_id", installation.user_id)
            .eq("platform_key", platformKey)
            .eq("page_key", pageKey)
            .eq("profile_key", profileKey)
            .maybeSingle();

          const changed = !existingCalibration ||
            JSON.stringify(existingCalibration.selectors ?? {}) !== JSON.stringify(selectors) ||
            JSON.stringify(existingCalibration.asset_aliases ?? {}) !== JSON.stringify(assetAliases);

          if (changed) {
            const row = {
              user_id: installation.user_id,
              platform_key: platformKey,
              page_key: pageKey,
              profile_key: profileKey,
              selectors,
              asset_aliases: assetAliases,
              metadata: { ...objectOrEmpty(existingCalibration?.metadata), ...metadata, last_uploaded_by: installId },
              source_install_id: installId,
              revision: (existingCalibration?.revision ?? 0) + 1,
              active: true,
              verified_at: new Date().toISOString(),
              updated_at: new Date().toISOString()
            };
            const { error: calibrationError } = await supabase
              .from("mv_platform_calibrations")
              .upsert(row, { onConflict: "user_id,platform_key,page_key,profile_key" });
            if (calibrationError) throw calibrationError;
          } else {
            await supabase.from("mv_platform_calibrations")
              .update({ verified_at: new Date().toISOString(), source_install_id: installId })
              .eq("id", existingCalibration.id);
          }
        }
      }

      const [{ data: centralSettings }, { data: cloudCalibration }] = await Promise.all([
        supabase.from("mv_settings").select("*").eq("user_id", installation.user_id).maybeSingle(),
        supabase.from("mv_platform_calibrations")
          .select("platform_key,page_key,profile_key,selectors,asset_aliases,metadata,revision,verified_at,updated_at")
          .eq("user_id", installation.user_id)
          .eq("platform_key", platformKey)
          .eq("page_key", pageKey)
          .eq("profile_key", profileKey)
          .eq("active", true)
          .maybeSingle()
      ]);

      const s = body?.status ?? {};
      const statusRow = {
        install_id: installId,
        extension_version: String(s.extension_version ?? ""),
        running: !!s.running,
        api_connected: !!s.api_connected,
        supabase_connected: true,
        is_demo: s.is_demo === true ? true : s.is_demo === false ? false : null,
        expiry_minutes: Number.isFinite(Number(s.expiry_minutes)) ? Number(s.expiry_minutes) : null,
        current_symbol: s.current_symbol ? String(s.current_symbol).slice(0, 32) : null,
        balance: Number.isFinite(Number(s.balance)) ? Number(s.balance) : null,
        pending_predictions: Math.max(0, Number(s.pending_predictions ?? 0)),
        resolved_predictions: Math.max(0, Number(s.resolved_predictions ?? 0)),
        synced_events: Math.max(0, Number(s.synced_events ?? 0)),
        queue_size: Math.max(0, Number(s.queue_size ?? 0)),
        last_message: s.last_message ? String(s.last_message).slice(0, 500) : null,
        metadata: { ...objectOrEmpty(s.metadata), platform_key: platformKey, page_key: pageKey, calibration_revision: cloudCalibration?.revision ?? null },
        updated_at: new Date().toISOString()
      };

      const { error: statusError } = await supabase.from("mv_extension_status")
        .upsert(statusRow, { onConflict: "install_id" });
      if (statusError) throw statusError;

      const settlement = await reconcileDemoTrade(supabase, installation, installId, statusRow);
      if (settlement.settled) {
        const cleanedMetadata = {
          ...objectOrEmpty(statusRow.metadata),
          openTrade: null,
          lastSettledTrade: settlement.trade ? {
            ...settlement.trade,
            result: settlement.result
          } : null
        };
        await supabase.from("mv_extension_status")
          .update({ metadata: cleanedMetadata })
          .eq("install_id", installId);
      }

      const { data: commands, error: commandError } = await supabase
        .from("mv_commands")
        .select("id,command_type,symbol,direction,expiry_seconds,confidence_score,payload,created_at")
        .eq("install_id", installId)
        .in("status", ["PENDING", "ACKNOWLEDGED"])
        .order("created_at", { ascending: true })
        .limit(5);
      if (commandError) throw commandError;

      if (commands?.length) {
        const ids = commands.map((c) => c.id);
        await supabase.from("mv_commands")
          .update({ status: "ACKNOWLEDGED", acknowledged_at: new Date().toISOString() })
          .in("id", ids)
          .eq("install_id", installId)
          .eq("status", "PENDING");
      }

      return json({
        ok: true,
        claimed: true,
        platform: platformKey,
        commands: commands ?? [],
        settings: centralSettings ?? null,
        calibration: cloudCalibration ?? null,
        settlement
      });
    }

    if (action === "complete") {
      const commandId = String(body?.command_id ?? "");
      const ok = body?.ok !== false;
      const commandStatus = ok ? "COMPLETED" : "FAILED";
      const errorMessage = body?.error ? String(body.error).slice(0, 1000) : null;
      const completedAt = new Date().toISOString();

      const { error: completeError } = await supabase.from("mv_commands")
        .update({
          status: commandStatus,
          error_message: errorMessage,
          completed_at: completedAt
        })
        .eq("id", commandId)
        .eq("install_id", installId);
      if (completeError) throw completeError;

      // The Agent completion is the authoritative execution acknowledgement.
      // A queued command is not considered executed until this callback arrives.
      const { error: decisionError } = await supabase.from("mv_trade_decisions")
        .update({
          decision: ok ? "EXECUTED_DEMO" : "EXECUTION_FAILED",
          block_reason: ok ? null : (errorMessage || "AGENT_COMMAND_FAILED")
        })
        .eq("executed_command_id", commandId)
        .eq("install_id", installId);
      if (decisionError) throw decisionError;

      return json({ ok: true, command_status: commandStatus });
    }

    return json({ error: "unknown_action" }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});