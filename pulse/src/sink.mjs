import { mkdir, appendFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export class AsyncColdSink {
  constructor(config) {
    this.config = config;
    this.path = resolve(process.cwd(), config.eventLogPath);
    this.queue = [];
    this.flushing = false;
    this.closed = false;
    this.stats = { queued: 0, written: 0, remoteWritten: 0, errors: 0 };
  }

  enqueue(record) {
    if (this.closed) return;
    this.queue.push(record);
    this.stats.queued++;
    queueMicrotask(() => this.flush());
  }

  async flush() {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;
    const batch = this.queue.splice(0, 100);
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await appendFile(this.path, batch.map((x) => JSON.stringify(x)).join("\n") + "\n", "utf8");
      this.stats.written += batch.length;
      await this.flushSupabase(batch);
    } catch (error) {
      this.stats.errors++;
      this.queue.unshift(...batch);
      console.error("[pulse:cold-sink]", error?.message || error);
    } finally {
      this.flushing = false;
      if (this.queue.length) setTimeout(() => this.flush(), 25).unref?.();
    }
  }

  async flushSupabase(batch) {
    const { supabaseUrl, supabaseBackendKey, userId } = this.config;
    if (!supabaseUrl || !supabaseBackendKey || !userId) return;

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
            mode: this.config.mode,
            maxCopyLatencyMs: item.decision.maxCopyLatencyMs
          }
        });
      }
    }

    const headers = {
      "Content-Type": "application/json",
      apikey: supabaseBackendKey,
      Authorization: `Bearer ${supabaseBackendKey}`,
      Prefer: "resolution=ignore-duplicates,return=minimal"
    };

    if (eventRows.length) {
      const res = await fetch(`${supabaseUrl}/rest/v1/pulse_events`, {
        method: "POST", headers, body: JSON.stringify(eventRows)
      });
      if (!res.ok) throw new Error(`pulse_events HTTP ${res.status}`);
      this.stats.remoteWritten += eventRows.length;
    }

    if (signalRows.length) {
      const res = await fetch(`${supabaseUrl}/rest/v1/pulse_signals`, {
        method: "POST", headers, body: JSON.stringify(signalRows)
      });
      if (!res.ok) throw new Error(`pulse_signals HTTP ${res.status}`);
      this.stats.remoteWritten += signalRows.length;
    }
  }

  async close() {
    this.closed = true;
    while (this.queue.length || this.flushing) {
      await this.flush();
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}
