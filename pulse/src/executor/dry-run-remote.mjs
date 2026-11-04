// Publishes CLOSED DRY_RUN positions to pulse_shadow_trades so the app can
// show the robot's simulated results. Only closed rows are written: open rows
// could be picked up by the older shadow exit job, and positions close within
// maxHoldMs anyway. Never blocks the executor; failures are retried a few times.
import { supabaseBackendHeaders } from "../supabase-backend-headers.mjs";

export const DRY_RUN_QUOTE_METHOD = "DRY_RUN_EXECUTOR_V1";
const TOKEN_DECIMALS = 6; // pump.fun tokens

const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const num = v => (v === null || v === undefined || v === "" ? null : Number(v));

export function dryRunTradeRow(p, userId) {
  const stakeSol = Number(BigInt(p.stake_lamports)) / 1e9;
  const tokens = Number(BigInt(p.tokens_raw));
  if (!(stakeSol > 0) || !(tokens > 0) || !p.signal_signature) return null;
  const price = stakeSol / (tokens / 10 ** TOKEN_DECIMALS);
  const receivedMs = num(p.event_received_ms) ?? p.opened_at_ms;
  return {
    user_id: userId, signal_signature: p.signal_signature, wallet: p.wallet, mint: p.mint,
    status: "CLOSED", quote_provider: "jupiter", quote_method: DRY_RUN_QUOTE_METHOD,
    shadow_stake_sol: stakeSol,
    entry_event_received_ts: iso(receivedMs), entry_ts: iso(p.entry_ts_ms),
    entry_delay_ms: Math.max(0, (p.entry_ts_ms ?? receivedMs) - receivedMs),
    entry_tokens: tokens, entry_spot_price_sol: price, entry_simulated_price_sol: price,
    entry_protocol_fee_rate: 0, entry_protocol_fee_sol: 0, cost_model_status: "COMPLETE",
    exit_reason: p.exit_reason, exit_ts: iso(p.closed_at_ms),
    net_pnl_sol: p.modeled_net_lamports === null ? null : Number(BigInt(p.modeled_net_lamports)) / 1e9,
    hold_ms: p.hold_ms ?? null, exit_rule_version: p.rule_version ?? null,
    last_mark_ts: iso(p.last_mark_ms), last_mark_net_pnl_pct: p.modeled_pct ?? null,
    max_favorable_excursion_pct: p.mfe_pct, max_adverse_excursion_pct: p.mae_pct,
    metadata: { executor: "DRY_RUN", outcome: p.outcome, leader_sold: Boolean(p.leader_sold),
      entry_roundtrip_pct: p.entry_roundtrip_pct ?? null, last_known_pct: p.last_known_pct ?? null,
      real_pnl: false, signed: false, broadcast: false }
  };
}

export class DryRunTradePublisher {
  constructor({ supabaseUrl, supabaseBackendKey, userId, fetchImpl = globalThis.fetch,
    sleep = ms => new Promise(r => setTimeout(r, ms)), retries = 3 } = {}) {
    this.url = supabaseUrl; this.key = supabaseBackendKey; this.userId = userId;
    this.fetch = fetchImpl; this.sleep = sleep; this.retries = retries;
    this.stats = { published: 0, failed: 0, skipped: 0 };
  }
  get enabled() { return Boolean(this.url && this.key && this.userId); }

  async publish(position) {
    if (!this.enabled) return false;
    const row = dryRunTradeRow(position, this.userId);
    if (!row) { this.stats.skipped++; return false; }
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const res = await this.fetch(`${this.url}/rest/v1/pulse_shadow_trades?on_conflict=user_id,signal_signature`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...supabaseBackendHeaders(this.key),
            Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify([row]), signal: AbortSignal.timeout(5000) });
        if (res.ok) { this.stats.published++; return true; }
        if (res.status < 500 && res.status !== 429) break;
      } catch { /* retry */ }
      if (attempt < this.retries) await this.sleep(1000 * 2 ** attempt);
    }
    this.stats.failed++;
    return false;
  }
}
