// DRY_RUN executor: turns PASS signals into hypothetical positions priced by
// real Jupiter quotes, then exits them with the Exit V2 thresholds on fresh
// sell quotes. It never holds a key, never builds a transaction and never
// sends anything: quotes are requested without a taker.
import { randomUUID } from "node:crypto";
import { preQuoteGate, entryDecision, entryFeatures, openPosition, markPosition,
  closePosition, DRY_RUN_RULE_VERSION } from "./dry-run-rules.mjs";

export class DryRunExecutor {
  constructor({ config, quotes, safety, journal, publisher = null, now = () => Date.now(),
    setTimer = setInterval, clearTimer = clearInterval, newId = randomUUID } = {}) {
    this.config = config; this.quotes = quotes; this.safety = safety; this.journal = journal;
    this.publisher = publisher;
    this.now = now; this.setTimer = setTimer; this.clearTimer = clearTimer; this.newId = newId;
    this.positions = new Map(); this.pendingMints = new Set(); this.seen = new Map();
    this.timer = null; this.ticking = false; this.stopped = false;
    this.stats = { evaluated: 0, would_buy: 0, skipped: 0, skip_reasons: {}, closed: 0,
      wins: 0, losses: 0, unknown: 0, modeled_net_lamports: 0n, exit_reasons: {}, errors: 0 };
  }

  start() {
    if (this.timer || this.stopped) return;
    this.timer = this.setTimer(() => { void this.tick(); }, this.config.quoteIntervalMs);
  }

  // Called from the observer for every normalized event; never awaited there.
  onEvent(event, decision) {
    if (this.stopped || !event) return Promise.resolve();
    if (event.side === "SELL") { this.#leaderSold(event); return Promise.resolve(); }
    if (decision?.decision !== "PASS") return Promise.resolve();
    if (this.#alreadySeen(event.signature)) return Promise.resolve();
    return this.#evaluate(event).catch(() => { this.stats.errors++; });
  }

  #alreadySeen(signature) {
    if (!signature) return true;
    if (this.seen.has(signature)) return true;
    this.seen.set(signature, this.now());
    if (this.seen.size > 5000) this.seen.delete(this.seen.keys().next().value);
    return false;
  }

  #leaderSold(event) {
    for (const p of this.positions.values())
      if (p.wallet === event.wallet && p.mint === event.mint) p.leader_sold = true;
  }

  #openCount() { return this.positions.size + this.pendingMints.size; }
  #mintOpen(mint) {
    if (this.pendingMints.has(mint)) return true;
    for (const p of this.positions.values()) if (p.mint === mint) return true;
    return false;
  }

  #skip(reason, features, extra = {}) {
    this.stats.skipped++;
    this.stats.skip_reasons[reason] = (this.stats.skip_reasons[reason] ?? 0) + 1;
    return this.journal.write("entry_decision", { decision: "SKIP", reason,
      rule_version: DRY_RUN_RULE_VERSION, features, ...extra });
  }

  async #evaluate(event) {
    this.stats.evaluated++;
    const startNow = this.now();
    const early = preQuoteGate({ event, config: this.config, nowMs: startNow,
      openCount: this.#openCount(), mintOpen: this.#mintOpen(event.mint) });
    if (early) return this.#skip(early, entryFeatures({ event, nowMs: startNow, openCount: this.#openCount() }));

    this.pendingMints.add(event.mint);
    try {
      const safety = await this.safety.check(event.mint);
      let buy = null, sell = null;
      if (safety.status === "NO_RISK_DETECTED") {
        buy = await this.quotes.buyQuote(event.mint, this.config.stakeLamports);
        if (buy.ok) sell = await this.quotes.sellQuote(event.mint, buy.quote.out_raw);
      }
      const nowMs = this.now();
      const features = entryFeatures({ event, buy, sell, safety, nowMs,
        openCount: this.positions.size });
      features.decision_latency_ms = nowMs - startNow;
      const d = entryDecision({ config: this.config, safety, buy, sell, nowMs });
      if (d.decision !== "WOULD_BUY" || this.stopped)
        return this.#skip(d.reason ?? "EXECUTOR_STOPPED", features, { roundtrip_pct: d.roundtrip_pct ?? null });
      const position = openPosition({ id: this.newId(), event, config: this.config, buy,
        features, roundtripPct: d.roundtrip_pct, nowMs });
      this.positions.set(position.id, position);
      this.stats.would_buy++;
      return this.journal.write("entry_decision", { decision: "WOULD_BUY", reason: null,
        rule_version: DRY_RUN_RULE_VERSION, position_id: position.id, features,
        roundtrip_pct: d.roundtrip_pct, price_impact_unknown: d.price_impact_unknown,
        stake_lamports: position.stake_lamports, tokens_raw: position.tokens_raw });
    } finally {
      this.pendingMints.delete(event.mint);
    }
  }

  // Re-quote every open position sequentially; overlapping ticks are skipped.
  async tick() {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      for (const p of [...this.positions.values()]) {
        if (this.stopped) break;
        const sell = await this.quotes.sellQuote(p.mint, p.tokens_raw);
        const result = markPosition(p, sell, this.config, this.now());
        if (result.exit_reason) await this.#close(p, result.exit_reason);
      }
    } catch { this.stats.errors++; }
    finally { this.ticking = false; }
  }

  async #close(position, reason) {
    closePosition(position, reason, this.now());
    this.positions.delete(position.id);
    const s = this.stats;
    s.closed++;
    s.exit_reasons[reason] = (s.exit_reasons[reason] ?? 0) + 1;
    if (position.outcome === "WIN") s.wins++;
    else if (position.outcome === "LOSS") s.losses++;
    else s.unknown++;
    if (position.modeled_net_lamports !== null) s.modeled_net_lamports += BigInt(position.modeled_net_lamports);
    // Shown in the app; never awaited so a slow database cannot delay exits.
    if (this.publisher) void this.publisher.publish({ ...position }).catch(() => {});
    return this.journal.write("position_closed", position);
  }

  snapshot() {
    const s = this.stats;
    return { mode: "DRY_RUN", rule_version: DRY_RUN_RULE_VERSION, real_orders_enabled: false,
      evaluated: s.evaluated, would_buy: s.would_buy, skipped: s.skipped, skip_reasons: s.skip_reasons,
      open: this.positions.size, closed: s.closed, wins: s.wins, losses: s.losses, unknown: s.unknown,
      modeled_net_sol: Number(s.modeled_net_lamports) / 1e9, exit_reasons: s.exit_reasons,
      errors: s.errors, quotes: this.quotes.stats ?? null, mint_safety: this.safety.stats ?? null,
      journal: this.journal.stats ?? null, published: this.publisher?.stats ?? null };
  }

  async close() {
    this.stopped = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    for (const p of this.positions.values())
      this.journal.write("position_open_at_shutdown", { ...p, outcome: "UNKNOWN" });
    this.positions.clear();
    await this.journal.flush();
  }
}

export async function createDryRunExecutor(config, deps = {}) {
  const { JupiterQuoteClient } = await import("./jupiter-quote-client.mjs");
  const { MintSafetyChecker } = await import("./mint-safety.mjs");
  const { DryRunJournal } = await import("./dry-run-journal.mjs");
  return new DryRunExecutor({
    config,
    quotes: deps.quotes ?? new JupiterQuoteClient({ apiKey: config.jupiterApiKey,
      minIntervalMs: config.jupiterMinIntervalMs, timeoutMs: config.jupiterTimeoutMs }),
    safety: deps.safety ?? new MintSafetyChecker({ rpcUrl: config.rpcUrl, timeoutMs: config.rpcTimeoutMs }),
    journal: deps.journal ?? new DryRunJournal(config.journalPath),
    ...deps
  });
}
