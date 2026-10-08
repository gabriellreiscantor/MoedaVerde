import { elapsedMs, monoNowNs } from "./clock.mjs";

export class HotDecisionEngine {
  constructor(config) {
    this.config = config;
    this.processed = new Map();
  }

  prune(nowMs) {
    const cutoff = nowMs - this.config.dedupeTtlMs;
    for (const [key, seenAt] of this.processed) {
      if (seenAt < cutoff) this.processed.delete(key);
    }
  }

  decide(event, receivedMonoNs) {
    const decisionStartNs = monoNowNs();
    const nowMs = Date.now();
    this.prune(nowMs);

    let decision = "PASS";
    let reason = null;
    const walletCfg = this.config.walletMap.get(event.wallet);

    if (!walletCfg) {
      decision = "SKIP";
      reason = "WALLET_NOT_WATCHED";
    } else if (!walletCfg.enabled || walletCfg.category === "BLOCKED") {
      decision = "SKIP";
      reason = "WALLET_DISABLED";
    } else if (walletCfg.category === "C") {
      decision = "SKIP";
      reason = "WALLET_OBSERVE_ONLY";
    } else if (event.side !== "BUY") {
      decision = "SKIP";
      reason = "NOT_BUY";
    } else if (this.processed.has(event.signature)) {
      decision = "SKIP";
      reason = "DUPLICATE";
    } else if (
      event.sourceToReceivedMs != null &&
      event.sourceToReceivedMs > walletCfg.maxCopyLatencyMs
    ) {
      decision = "SKIP";
      reason = "EVENT_TOO_OLD";
    }

    this.processed.set(event.signature, nowMs);
    const decisionEndNs = monoNowNs();

    return {
      decision,
      reason,
      walletCategory: walletCfg?.category ?? null,
      maxCopyLatencyMs: walletCfg?.maxCopyLatencyMs ?? null,
      receivedToDecisionMs: elapsedMs(receivedMonoNs, decisionEndNs),
      engineOnlyMs: elapsedMs(decisionStartNs, decisionEndNs),
      decisionTsMs: nowMs
    };
  }
}
