import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {getQuoteReserveEvidence} from "./quote-diagnostics.mjs";
import {EXIT_V2_RULES,EXIT_V2_RULE_VERSION,evaluateExitV2,applyExitV2} from "./exit-engine-v2.mjs";
import {openTradeCompareAndSetFilter,verifiedPatchAck} from "./exit-persist-guard.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RULES = EXIT_V2_RULES;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// The function uses a privileged key to persist SHADOW rows. Never take user_id
// from an unverified JWT payload; validate the bearer with Supabase Auth first.
async function authenticatedUserId(req:Request):Promise<string|null>{
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer\s+\S+$/i.test(auth))return null;
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!key)throw new Error("SUPABASE_AUTH_ENV_MISSING");
 const res=await fetch(url+"/auth/v1/user",{
   headers:{apikey:key,Authorization:auth}
 });
 if(!res.ok)return null;
 const data=await res.json();
 return typeof data?.id==="string"&&data.id.length>0?data.id:null;
}

async function getOpenTrades(userId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");

  const q = new URLSearchParams({
    select: "id,signal_signature,wallet,mint,status,shadow_stake_sol,entry_ts,entry_tokens,entry_protocol_fee_rate,max_favorable_excursion_pct,max_adverse_excursion_pct,last_mark_ts,metadata",
    user_id: "eq." + userId,
    status: "eq.OPEN",
    order: "created_at.asc",
    limit: String(RULES.maxOpenPositions+1),
  });

  const res = await fetch(url + "/rest/v1/pulse_shadow_trades?" + q, {
    headers: { apikey: key, Authorization: "Bearer " + key },
  });
  if (!res.ok) throw new Error("OPEN_TRADES_HTTP_" + res.status);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function patchTrade(userId: string, id: string, patch: Record<string, unknown>, loadedLastMarkTs: string | null) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_SERVER_ENV_MISSING");

  const q=new URLSearchParams(openTradeCompareAndSetFilter(id,userId,loadedLastMarkTs));
  q.set("select","id"); // Require an actual updated row, not merely HTTP 204.

  const res = await fetch(url + "/rest/v1/pulse_shadow_trades?" + q, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: "Bearer " + key,
      Prefer: "return=representation",
    },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("PATCH_TRADE_HTTP_" + res.status);
  return verifiedPatchAck(await res.json(),id);
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok:false, error:"METHOD_NOT_ALLOWED" }, 405);

  let userId:string|null=null;
  try { userId=await authenticatedUserId(req); }
  catch { return json({ok:false,error:"AUTH_VALIDATION_UNAVAILABLE"},503); }
  if(!userId)return json({ok:false,error:"AUTH_USER_INVALID"},401);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch {}
  const requested = Number(body.duration_ms || 30000);
  const durationMs = Math.max(5000, Math.min(30000, Number.isFinite(requested) ? requested : 30000));

  try {
    const open = await getOpenTrades(userId);
    if(open.length>RULES.maxOpenPositions)
      return json({ok:false,mode:"shadow",error:"OPEN_POSITION_CAP_EXCEEDED_REQUIRES_REVIEW",
        observed_open_at_least:open.length,max_open_positions:RULES.maxOpenPositions,
        real_execution_enabled:false},409);
    if (!open.length) {
      return json({ok:true,mode:"shadow",rules_version:EXIT_V2_RULE_VERSION,
        duration_ms:0,open_before:0,closed_count:0,closed:[],marks:0,
        message:"NO_OPEN_SHADOW_POSITIONS",real_execution_enabled:false });
    }

    const byMint = new Map(open.map((x:any) => [String(x.mint), x]));
    // Single-position-per-mint expectation is explicit; do not silently drop
    // one of two OPEN positions and pretend all have been monitored.
    if(byMint.size!==open.length)return json({
      ok:false,mode:"shadow",error:"DUPLICATE_OPEN_MINT_REQUIRES_REVIEW",
      open_before:open.length,unique_mints:byMint.size
    },409);
    const loadedLastMarks=new Map(open.map((x:any)=>[String(x.id),x.last_mark_ts||null]));
    const touched = new Set<string>();
    const closed: Record<string, unknown>[] = [];
    let marks = 0;
    let ignoredOwnEntryTicks=0;
    let windowsWithoutValidPrice=0;
    const rejectedTicks:Record<string,number>={};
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

          const tickSignature=String(raw.signature||raw.txSignature||raw.tx||"");
          if(tickSignature && tickSignature===String(position.signal_signature||"")){
            ignoredOwnEntryTicks++;return;
          }
          const result=evaluateExitV2(position,raw,tsMs);
          if(result.status!=="VALID_SHADOW_MARK"){
            const key=result.reject_reason||"UNKNOWN";
            rejectedTicks[key]=(rejectedTicks[key]||0)+1;
            return;
          }
          applyExitV2(position,result);
          marks++;
          touched.add(String(position.id));

          if (result.exit_reason) {
            closed.push({
              mint,
              reason: result.exit_reason,
              net_pnl_sol: position.net_pnl_sol,
              net_pnl_pct: result.net_pct,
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

    windowsWithoutValidPrice=open.filter(x=>!touched.has(String(x.id))).length;
    const persistedClosed:Record<string,unknown>[]=[];
    let concurrentStateConflicts=0,positionsPersisted=0;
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
        exit_v2_readiness:"SPARSE_OBSERVED_TICKS_ONLY",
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
      const applied=await patchTrade(userId,String(position.id),patch,
        loadedLastMarks.get(String(position.id))||null);
      if(!applied){concurrentStateConflicts++;continue;}
      positionsPersisted++;
      if(position.status==="CLOSED")persistedClosed.push({
        mint:position.mint,reason:position.exit_reason,
        net_pnl_sol:position.net_pnl_sol,
        net_pnl_pct:position.last_mark_net_pnl_pct,hold_ms:position.hold_ms
      });
    }

    return json({
      ok: connected && !providerError && concurrentStateConflicts===0,
      error:concurrentStateConflicts?"EXIT_STATE_CHANGED_DURING_WINDOW":null,
      mode: "shadow",
      rules_version: EXIT_V2_RULE_VERSION,
      duration_ms: durationMs,
      open_before: open.length,
      open_after:concurrentStateConflicts?null:open.length-persistedClosed.length,
      closed_count:persistedClosed.length,
      closed:persistedClosed,
      observed_exit_candidates:closed.length,
      positions_persisted:positionsPersisted,
      concurrent_state_conflicts:concurrentStateConflicts,
      marks,
      rejected_ticks_by_reason:rejectedTicks,
      own_entry_ticks_ignored:ignoredOwnEntryTicks,
      positions_without_valid_price_in_window:windowsWithoutValidPrice,
      no_tick_is_not_success_or_stop:true,
      observation_only:true,real_execution_enabled:false,
      provider: { connected, error: providerError },
    }, concurrentStateConflicts?409:connected && !providerError?200:502);
  } catch (e) {
    return json({ ok:false, mode:"shadow", error:e instanceof Error ? e.message : "UNKNOWN_ERROR" }, 500);
  }
});
