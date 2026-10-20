import { mkdir, appendFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {supabaseBackendHeaders} from './supabase-backend-headers.mjs';

export class AsyncColdSink {
  constructor(config) {
    this.config = config;
    this.path = resolve(process.cwd(), config.eventLogPath);
    this.queue = [];
    this.flushing = false;
    this.closed = false;
    this.locallyWritten = new WeakSet();
    this.retryTimer = null;
    this.retryAttempt = 0;
    this.stats = { queued: 0, written: 0, remoteWritten: 0, errors: 0 };
  }

  enqueue(record) {
    if (this.closed) return;
    this.queue.push(record);
    this.stats.queued++;
    queueMicrotask(() => this.flush());
  }

  async flush() {
    if (this.flushing || this.queue.length === 0 || this.retryTimer) return;
    this.flushing = true;
    const batch = this.queue.splice(0, 100);
    try {
      // Local append is exactly once per in-memory record, even if the
      // remote PostgREST request fails and needs a retry.
      const unwritten = batch.filter(item => !this.locallyWritten.has(item));
      if (unwritten.length) {
        await mkdir(dirname(this.path), { recursive: true });
        await appendFile(this.path, unwritten.map(x => JSON.stringify(x)).join("\n") + "\n", "utf8");
        for (const item of unwritten) this.locallyWritten.add(item);
        this.stats.written += unwritten.length;
      }
      await this.flushSupabase(batch);
      this.retryAttempt = 0;
    } catch (error) {
      this.stats.errors++;
      this.queue.unshift(...batch);
      this.retryAttempt++;
      const delay = Math.min(30000, 500 * 2 ** Math.min(6, this.retryAttempt - 1));
      if (!this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.flush();
        }, delay);
      }
      console.error("[pulse:cold-sink]", error?.message || error);
    } finally {
      this.flushing = false;
      if (this.queue.length && !this.retryTimer) queueMicrotask(() => this.flush());
    }
  }

  async flushSupabase(batch) {
    const { supabaseUrl, supabaseBackendKey, userId } = this.config;
    if (!supabaseUrl || !supabaseBackendKey || !userId) return;

    const {eventRows,signalRows}=coldRows(this.config,batch);

    const headers = {
      "Content-Type": "application/json",
      ...supabaseBackendHeaders(supabaseBackendKey),
      Prefer: "resolution=ignore-duplicates,return=minimal"
    };

    if (eventRows.length) {
      const res = await fetch(`${supabaseUrl}/rest/v1/pulse_events?on_conflict=user_id,provider,signature`, {
        method: "POST", headers, body: JSON.stringify(eventRows),signal:AbortSignal.timeout(5000)
      });
      if (!res.ok) throw new Error(`pulse_events HTTP ${res.status}`);
      this.stats.remoteWritten += eventRows.length;
    }

    if (signalRows.length) {
      const res = await fetch(`${supabaseUrl}/rest/v1/pulse_signals?on_conflict=user_id,signature`, {
        method: "POST", headers, body: JSON.stringify(signalRows),signal:AbortSignal.timeout(5000)
      });
      if (!res.ok) throw new Error(`pulse_signals HTTP ${res.status}`);
      this.stats.remoteWritten += signalRows.length;
    }
  }

  async close() {
    this.closed = true;
    // Do not hang termination forever if Supabase is down. The append-only
    // local WAL is still written; remote sync may be incomplete and is
    // explicitly reported rather than claimed successful.
    const until = Date.now() + 5000;
    while ((this.queue.length || this.flushing) && Date.now() < until) {
      if (this.retryTimer) {
        // A remote failure was already persisted in the local append-only log.
        // Stop remote retries during shutdown instead of hammering Supabase.
        clearTimeout(this.retryTimer); this.retryTimer = null;
        break;
      }
      await this.flush();
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (this.queue.length) console.error("[pulse:cold-sink] shutdown with pending remote records:", this.queue.length);
  }
}


// Shared serialization; no network or credentials are copied into records.
export function coldRows(config,batch){
    const {userId}=config;
    const eventRows = [];
    const signalRows = [];
    for (const item of batch) {
      if (item.kind === "event") {
        eventRows.push({
          user_id: userId,
          provider: item.event.provider,
          signature: item.event.signature,
          wallet: item.event.wallet,
          mint: item.event.mint,
          side: item.event.side,
          sol_amount: item.event.solAmount,
          token_amount: item.event.tokenAmount,
          pool: item.event.pool,
          source_event_ts: item.event.sourceEventTsMs ? new Date(item.event.sourceEventTsMs).toISOString() : null,
          received_ts: new Date(item.event.receivedTsMs).toISOString(),
          source_to_received_ms: item.event.sourceToReceivedMs,
          raw_metadata: item.event.raw
        });
      } else if (item.kind === "signal") {
        signalRows.push({
          user_id: userId,
          signature: item.signature,
          wallet: item.wallet,
          mint: item.mint,
          decision: item.decision.decision,
          skip_reason: item.decision.reason,
          wallet_category: item.decision.walletCategory,
          received_to_decision_ms: item.decision.receivedToDecisionMs,
          engine_only_ms: item.decision.engineOnlyMs,
          decision_ts: new Date(item.decision.decisionTsMs).toISOString(),
          config_snapshot: {
            mode: config.mode,
            maxCopyLatencyMs: item.decision.maxCopyLatencyMs
          }
        });
      }
    }

    return {eventRows,signalRows};
}
