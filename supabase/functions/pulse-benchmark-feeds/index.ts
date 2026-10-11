import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { decideShadowCopy, MAX_SHADOW_POSITIONS } from "./shadow-entry-gate.mjs";
import { PROBE_WINDOW_MS } from "./probe-rotation.mjs";
import { selectDiscoveryProbeCandidates } from "./discovery-probes.mjs";
import { selectActivityAwareProbeWallets,ACTIVITY_LOOKBACK_MS,ACTIVITY_ROWS_PER_WALLET } from "./activity-probes.mjs";
import { persistCapturedEvents } from "./event-persistence.mjs";
import { selectTargetedCandidates,summarizeTargetedObservation } from "./targeted-candidates.mjs";
import { summarizeLatencyEvidence } from "./latency-evidence.mjs";
import { createReserveTape, appendReserveTick, POST_EXIT_TAIL_MS } from "./reserve-tape.mjs";
import { getQuoteReserveEvidence, classifyPumpdevQuote, missingQuoteReasonCounts } from "./quote-diagnostics.mjs";
import { modelShadowCurveEntry } from "./quote-builder.mjs";
import {EXIT_V2_RULE_VERSION,evaluateExitV2,applyExitV2} from "./exit-engine-v2.mjs";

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
  receivedPerfMs?: number; // Local monotonic receipt, not source timestamp.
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
  // Read all registry rows to prevent any BLOCKED or disabled wallet being probed.
  const query = new URLSearchParams({
    select: "address,alias,category,enabled,stake_multiplier,created_at",
    user_id: `eq.${userId}`,
    limit: "200",
  });
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const res = await fetch(`${url}/rest/v1/pulse_wallets?${query}`, { headers });
  if (!res.ok) throw new Error(`WALLET_LOOKUP_HTTP_${res.status}`);
  const all = await res.json();
  if (!Array.isArray(all)) throw new Error("WALLET_LOOKUP_INVALID");
  const active = all.filter(x => x.enabled === true && ["B","C"].includes(x.category))
    .map(x => ({ ...x, probe_source: "REGISTRY" }));
  // Discovery is an optional C-only observation. If it fails, the usual B/C
  // registry stream continues unchanged. No registry write, no promotion.
  let discoveryStatus = "OK";
  let discovery = [];
  try {
    const q = new URLSearchParams({
      select: "address,scan_count,distinct_mints,buy_sol_total,last_seen_at,qualification",
      user_id: `eq.${userId}`,
      order: "last_seen_at.desc",
      limit: "100",
    });
    const r = await fetch(`${url}/rest/v1/pulse_wallet_candidate_rollup?${q}`, { headers });
    if (!r.ok) discoveryStatus = "UNAVAILABLE_HTTP_" + r.status;
    else {
      const rows = await r.json();
      if (!Array.isArray(rows)) discoveryStatus = "INVALID_DISCOVERY_RESPONSE";
      else discovery = selectDiscoveryProbeCandidates(rows, all, Date.now());
    }
  } catch { discoveryStatus = "UNAVAILABLE"; }
  // Query each eligible C individually. A busy wallet must never evict all
  // other Cs from a shared 1000-row PostgREST result. B receives no priority.
  // These are bounded recent samples, not a complete six-hour activity log.
  let activityStatus="OK_BOUNDED_PER_WALLET";
  let activityRows:Record<string,unknown>[]=[];
  let activitySampleCappedWallets=0;
  const observeCs=[...active,...discovery].filter(x=>x.category==="C");
  try {
    const since=new Date(Date.now()-ACTIVITY_LOOKBACK_MS).toISOString();
    const results=await Promise.all(observeCs.map(async wallet=>{
      const q=new URLSearchParams({
        select:"wallet,signature,side,received_ts",
        user_id:`eq.${userId}`,
        wallet:`eq.${wallet.address}`,
        received_ts:`gte.${since}`,
        order:"received_ts.desc",
        limit:String(ACTIVITY_ROWS_PER_WALLET)
      });
      const r=await fetch(`${url}/rest/v1/pulse_events?${q}`,{headers});
      if(!r.ok)throw new Error("WALLET_ACTIVITY_HTTP_"+r.status);
      const rows=await r.json();
      if(!Array.isArray(rows))throw new Error("WALLET_ACTIVITY_INVALID");
      if(rows.some(x=>x.wallet!==wallet.address))throw new Error("WALLET_ACTIVITY_MISMATCH");
      return rows;
    }));
    activitySampleCappedWallets=results.filter(x=>x.length>=ACTIVITY_ROWS_PER_WALLET).length;
    activityRows=results.flat();
  }catch{
    activityStatus="PARTIAL_HISTORY_FAIR_ROTATION";
    activityRows=[];
    activitySampleCappedWallets=0;
  }
  return { rows: [...active, ...discovery], discovery_status: discoveryStatus,
    discovery_candidates_eligible: discovery.length,registry_all:all,
    activity_status:activityStatus,activity_rows:activityRows,
    activity_sampled_wallets:activityStatus==="OK_BOUNDED_PER_WALLET"?observeCs.length:0,
    activity_sample_capped_wallets:activitySampleCappedWallets,
    activity_max_rows_per_wallet:ACTIVITY_ROWS_PER_WALLET };
}

// Only server-fetched latest-scanner candidates can enter targeted observation.
// Client supplies a boolean mode, never wallets or an approval category.
async function loadTargetedCandidates(userId:string,registered:Record<string,unknown>[]){
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)throw new Error("SUPABASE_SERVER_ENV_MISSING");
 const headers={apikey:key,Authorization:"Bearer "+key};
 const scanQ=new URLSearchParams({select:"id,created_at,status,mode",
   user_id:"eq."+userId,order:"created_at.desc",limit:"1"});
 const scanRes=await fetch(url+"/rest/v1/pulse_scans?"+scanQ,{headers});
 if(!scanRes.ok)throw new Error("TARGETED_SCAN_LOOKUP_HTTP_"+scanRes.status);
 const scans=await scanRes.json();
 if(!Array.isArray(scans))throw new Error("TARGETED_SCANS_INVALID");
 const scan=scans[0];
 if(!scan)return selectTargetedCandidates(null,[],registered,Date.now());
 // Scanner rows are not wallet approvals; sample both highest-score leads.
 const candidateQ=new URLSearchParams({select:"address,activity_score,buy_sol_total,buy_count,category_suggestion",
   user_id:"eq."+userId,scan_id:"eq."+scan.id,order:"activity_score.desc",limit:"100"});
 const candRes=await fetch(url+"/rest/v1/pulse_wallet_candidates?"+candidateQ,{headers});
 if(!candRes.ok)throw new Error("TARGETED_CANDIDATES_LOOKUP_HTTP_"+candRes.status);
 const candidates=await candRes.json();
 if(!Array.isArray(candidates))throw new Error("TARGETED_CANDIDATES_INVALID");
 return selectTargetedCandidates(scan,candidates,registered,Date.now());
}

async function persistEvents(userId: string, events: CapturedEvent[]) {
  const url=Deno.env.get("SUPABASE_URL");
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key)throw new Error("SUPABASE_SERVER_ENV_MISSING");
  return await persistCapturedEvents({userId,url,key,events});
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
  return modelShadowCurveEntry(event,stakeMultiplier);
}


// Same-window and manual window share the EXACT V2 experimental exit logic.
// No new optimized thresholds; only observed post-entry SOL-curve reserve ticks.
function markShadowInWindow(position: Record<string,any>, raw: Record<string,unknown>, tsMs: number){
 const mark=evaluateExitV2(position,raw,tsMs);
 if(mark.status!=="VALID_SHADOW_MARK")return {valid:false,reject_reason:mark.reject_reason};
 applyExitV2(position,mark);
 position.metadata.in_window_exit_marks=(position.metadata.in_window_exit_marks||0)+1;
 if(mark.exit_reason)
   position.metadata.exit_observation_method="same_window_pumpdev_trade_reserves";
 return {valid:true,exit_reason:mark.exit_reason};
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
  if(body.mode!=null && body.mode!=="candidate_observation")
    return json({ok:false,error:"UNSUPPORTED_PROBE_MODE"},400);
  const targetedMode=body.mode==="candidate_observation";
  // Only an exact previously displayed scanner ID may pin a multi-window
  // series; never accept wallet addresses or eligibility from the client.
  const expectedScanId=body.expected_scan_id;
  if(targetedMode&&expectedScanId!=null&&
    (typeof expectedScanId!=="string"||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedScanId)))
    return json({ok:false,error:"INVALID_EXPECTED_SCANNER_ID"},400);

  // PumpPortal is benchmark-only: never block valid PumpDev SHADOW
  // observations because the secondary provider is unavailable.
  const pumpPortalKey = Deno.env.get("PUMPPORTAL_API_KEY");

  try {
    const probeLookup = await getProbeWallets(userId);
    const registry = probeLookup.rows;
    // Five anonymous subscription slots total; reserve stream capacity for exits.
    const ANONYMOUS_FEED_SLOTS = 5;
    // 1 B + rotating C where available: reserve >=3 anonymous slots for price tapes.
    // Do not promote C to trade eligibility; speed/inclusion advantage unproven.
    const WALLET_PROBE_SLOTS = 2;
    const selectionNowMs=Date.now();
    const targeted=targetedMode?
      await loadTargetedCandidates(userId,probeLookup.registry_all):null;
    if(targetedMode&&expectedScanId!=null&&targeted?.scan_id!==expectedScanId)
      return json({ok:false,error:"TARGETED_SCANNER_CHANGED",mode:"candidate_observation",
        requires_scanner:true},409);
    const selection = targetedMode ? {
      selected:targeted.selected,
      counts:{active_B:0,active_C:targeted.eligible_count||0,
        selected_B:0,selected_C:targeted.selected.length,
        selected_total:targeted.selected.length,total_available:targeted.eligible_count||0},
      rotation_policy:"TOP_2_LATEST_SCANNER_OBSERVE_ONLY_C",
      activity_probe:{mode:"TARGETED_SCANNER_C_ONLY",eligible_C_count:0,
        priority_selected:false,last_observed_activity_at:null}
    } : selectActivityAwareProbeWallets(
      registry,probeLookup.activity_rows,
      Math.floor(selectionNowMs / PROBE_WINDOW_MS),WALLET_PROBE_SLOTS,selectionNowMs);
    const probes = selection.selected;
    if(targetedMode&&!probes.length)
      return json({ok:false,error:targeted.status||"NO_RECENT_SCANNER_CANDIDATES",
        mode:"candidate_observation",requires_scanner:true},409);
    if (!probes.length) return json({ ok: false, error: "NO_ACTIVE_PULSE_WALLET" }, 409);

    const wallets = probes.map((x) => String(x.address)).filter(Boolean);
    const walletSet = new Set(wallets);
    const categoryByWallet = new Map(probes.map((x) => [String(x.address), String(x.category || "C")]));
    const stakeByWallet = new Map(probes.map((x) => [String(x.address), Number(x.stake_multiplier || 1)]));
    const sourceByWallet = new Map(probes.map((x) => [String(x.address), String(x.probe_source || "REGISTRY")]));
    const discoveryProbeCoverage = {
      ...selection.counts,
      targeted_candidate_observation:targetedMode,
      discovery_lookup_status: probeLookup.discovery_status,
      discovery_eligible: probeLookup.discovery_candidates_eligible,
      discovery_selected: probes.filter((p) => p.probe_source === "DISCOVERY_OBSERVE_ONLY").length,
      activity_lookup_status: probeLookup.activity_status,
      activity_event_rows: probeLookup.activity_rows.length,
      activity_sampled_wallets:probeLookup.activity_sampled_wallets,
      activity_sample_capped_wallets:probeLookup.activity_sample_capped_wallets,
      activity_max_rows_per_wallet:probeLookup.activity_max_rows_per_wallet,
      activity_priority_mode:targetedMode?"TARGETED_SCANNER_C_ONLY":selection.activity_probe.mode,
      activity_eligible_C:targetedMode?0:selection.activity_probe.eligible_C_count,
      activity_priority_selected:targetedMode?false:selection.activity_probe.priority_selected,
      activity_last_observed_at:targetedMode?null:selection.activity_probe.last_observed_activity_at,
      activity_lookback_hours:ACTIVITY_LOOKBACK_MS/3600000,
    };
    const openShadowMints = await getOpenShadowMints(userId);
    // Cut off provider callbacks synchronously before any async persistence.
    // Otherwise late websocket messages can create signals after the event
    // evidence array was snapshotted by persistCapturedEvents.
    let captureActive = true;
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
    const exitRejects=new Map<string,number>();
    let exitValidMarks=0;
    const MAX_RESERVE_SUBSCRIPTIONS = Math.max(0, ANONYMOUS_FEED_SLOTS - wallets.length);
    let pumpdevSocket: WebSocket | null = null;
    const recordReserve = (signature: string, event: CapturedEvent, raw: Record<string, unknown>) => {
      const evidence=getQuoteReserveEvidence({provider:"pumpdev",raw});
      if(evidence.status!=="VALID_RESERVES")return;
      const sol=evidence.vSolRaw,tokens=evidence.vTokensRaw;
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
      const quoteReadyPerfMs = performance.now();
      if (!entry) {
        invalidEntryQuotes.add(event.signature);
        const evidence=classifyPumpdevQuote(event);
        invalidQuoteReasons.set(event.signature,
          evidence==="VALID_RESERVES"?"CURVE_MODEL_REJECTED":evidence);
        return;
      }
      // Baseline entry at event receipt is a model assumption, never an executed fill.
      entry.metadata.entry_delay_zero_is_model_baseline = true;
      entry.metadata.quote_ready_after_receive_ms =
        typeof event.receivedPerfMs==="number"?
          Math.max(0, Number((quoteReadyPerfMs-event.receivedPerfMs).toFixed(3))):null;
      entry.metadata.quote_ready_observed_ts = new Date().toISOString();
      entry.metadata.quote_ready_scope = "PUMPDEV_RECEIVE_TO_LOCAL_MODEL_NO_TRANSACTION";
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
        if (!captureActive) return;
        const receivedTsMs = Date.now();
        const receivedPerfMs = performance.now();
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
                const mark=markShadowInWindow(position, raw, receivedTsMs);
                if(mark.valid)exitValidMarks++;
                else if(mark.reject_reason)exitRejects.set(mark.reject_reason,
                  (exitRejects.get(mark.reject_reason)||0)+1);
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
          if(event)event.receivedPerfMs=receivedPerfMs;
          if (event && walletSet.has(event.wallet)) {
            captured.push(event);
            if (!signalBySignature.has(event.signature)) {
              const engineStart = performance.now();
              const category = categoryByWallet.get(event.wallet) || "C";
              // Strict SHADOW-only reservation cap (existing OPEN mints + this window).
              // Conservative: closed positions do not release a slot until next window.
              const gate = decideShadowCopy({
                side: event.side,
                category: targetedMode ? "C" : category,
                mintAlreadyReserved: openShadowMints.has(event.mint),
                reservedMintCount: openShadowMints.size,
                maxPositions: MAX_SHADOW_POSITIONS,
              });
              // Targeted scanner candidates are forced to observation even if
              // provider metadata or future registry updates disagree.
              const decision = targetedMode ? "SKIP" : gate.decision;
              const skipReason = targetedMode ? "TARGETED_OBSERVE_ONLY_CATEGORY_C" : gate.skipReason;
              const decisionPerfMs=performance.now();
              const decisionTsMs = Date.now();
              signalBySignature.set(event.signature, {
                signature: event.signature,
                wallet: event.wallet,
                mint: event.mint,
                decision,
                skip_reason: skipReason,
                wallet_category: category,
                received_to_decision_ms: Math.max(0, Number((decisionPerfMs - receivedPerfMs).toFixed(3))),
                engine_only_ms: Math.max(0, Number((decisionPerfMs - engineStart).toFixed(3))),
                decision_ts: new Date(decisionTsMs).toISOString(),
                config_snapshot: { mode: "shadow", provider_first_seen: provider, probe_source: sourceByWallet.get(event.wallet) || "REGISTRY" }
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
    // The listener runs synchronously on the event loop; flip this before
    // closing sockets or awaiting PostgREST, so no later event can mutate
    // signalBySignature/captured during database persistence.
    captureActive = false;
    const eventsAtCaptureClose = captured.length;
    const signalsAtCaptureClose = signalBySignature.size;
    for(const timer of pendingTokenReleases.values())clearTimeout(timer);
    pendingTokenReleases.clear();
    for (const ws of sockets) {
      try { ws.close(1000, "benchmark-complete"); } catch {}
    }

    // A 2xx insert is not enough: verify the durable signature set before
    // any shadow signal can be considered persisted. No synthetic backfill.
    const eventPersistence=await persistEvents(userId,captured);
    if (captured.length!==eventsAtCaptureClose ||
        signalBySignature.size!==signalsAtCaptureClose ||
        eventPersistence.captured_count!==eventsAtCaptureClose ||
        eventPersistence.verified_event_count!==eventPersistence.unique_event_count ||
        [...signalBySignature.keys()].some(signature=>
          !captured.some(event=>event.signature===signature)))
      throw new Error("CAPTURE_PERSISTENCE_SNAPSHOT_MISMATCH");
    eventPersistence.capture_closed_before_persist=true;
    eventPersistence.final_signal_count=signalsAtCaptureClose;
    eventPersistence.final_capture_count=eventsAtCaptureClose;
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
    const latencyEvidence = summarizeLatencyEvidence(captured, [...signalBySignature.values()], shadowEntries);
    const shadowQuoteQuality = {
      pass_signals: passSignals,
      quoted_entries: shadowEntries.length,
      missing_quote: unquotedPasses,
      missing_quote_reasons: failedReasonCounts,
      verified_wsol_alias_entries:shadowEntries.filter(row=>
        (row.metadata as Record<string,unknown>)?.reserve_evidence_source==="VQUOTE_WSOL_VERIFIED").length,
      rejected_entry_no_valid_reserves: invalidEntryQuotes.size,
      missing_token_stream_count: tokenStreamSkippedMints.size,
      missing_token_stream_mints: [...tokenStreamSkippedMints].slice(0,10),
      max_wallet_streams: WALLET_PROBE_SLOTS,
      max_token_streams: MAX_RESERVE_SUBSCRIPTIONS,
      max_anonymous_subscriptions: ANONYMOUS_FEED_SLOTS,
      reserve_tape_count: reserveTapes.size,
      post_original_exit_tail_ms: POST_EXIT_TAIL_MS,
      reserve_tape_max_ticks: 192,
      exit_engine_version:EXIT_V2_RULE_VERSION,
      valid_exit_marks:exitValidMarks,
      rejected_exit_ticks_by_reason:Object.fromEntries(exitRejects),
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

    const targetedObservation=targetedMode?
      {mode:"CANDIDATE_OBSERVE_ONLY",scan_id:targeted.scan_id,scan_at:targeted.scan_at,
        count:probes.length,observations:summarizeTargetedObservation(probes,captured),
        new_wallet_qualification:false,approved_for_copy:false,real_trades:false,
        note:"A 30-second wallet trade observation is not evidence of profitability, fill speed, or category B eligibility."}
      :null;
    if(targetedMode && (passSignals!==0||shadowEntries.length!==0))
      throw new Error("TARGETED_OBSERVATION_EXCLUSIVITY_FAILED");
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
      provider_status: { ...status, monitored_wallets: wallets,
        probe_mode:targetedMode?"CANDIDATE_OBSERVE_ONLY":"B_C_SHADOW_BENCHMARK",
        targeted_observation:targetedObservation,event_persistence: eventPersistence,
        shadow_quote_quality: shadowQuoteQuality,
        probe_coverage: discoveryProbeCoverage, latency_observability: latencyEvidence, probe_rotation_policy: selection.rotation_policy,
        coverage_policy_note:"B_PRIORITY_WITH_ONE_ROTATING_C_PLUS_DISCOVERY_C_OBSERVE_ONLY" },
    });

    return json({
      ok: pumpdevHealthy,
      mode: "shadow",
      observation_mode:targetedMode?"CANDIDATE_OBSERVE_ONLY":"B_C_SHADOW_BENCHMARK",
      secondary_provider_healthy: status.pumpportal.connected && !status.pumpportal.error,
      benchmark_comparable: bothConnected && matched > 0,
      wallets: probes.map((p) => ({ address: p.address, alias: p.alias || null, category: p.category || null, source: p.probe_source || "REGISTRY" })),
      probe_coverage: discoveryProbeCoverage, latency_observability: latencyEvidence,
      event_persistence: eventPersistence,
      targeted_observation:targetedObservation,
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
