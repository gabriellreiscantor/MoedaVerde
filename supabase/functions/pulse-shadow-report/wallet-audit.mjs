// Wallet-level, SHADOW-only research audit. No promotion or trading decisions.
// Delayed scenarios are same-original-exit-tick estimates, not counterfactual exit signals.
const isFiniteNumber = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const val = value => Number(value);
const TARGET_DELAYS = Object.freeze([250, 500]);
const MIN_CLOSED_TRADES = 30;
const MIN_DISTINCT_MINTS = 5;
const MIN_DELAY_SAMPLES = 30;

export function auditShadowWallets(rawTrades = [], analyzedTrades = []) {
  if (!Array.isArray(rawTrades) || !Array.isArray(analyzedTrades)) {
    throw new TypeError("Expected raw trades and analyzed trades arrays");
  }
  const reportsById = new Map(analyzedTrades.map(t => [String(t?.trade_id || ""), t]));
  const groups = new Map();
  const uniqueIds = new Set();
  for (const row of rawTrades) {
    if (!row || typeof row.wallet !== "string" || !row.wallet) continue;
    const key = String(row.id || "");
    if (!key || uniqueIds.has(key)) continue;
    uniqueIds.add(key);
    let group = groups.get(row.wallet);
    if (!group) {
      group = { wallet: row.wallet, observed_trades: 0, open_trades: 0,
        closed_trades: 0, closed_with_pnl: 0, modeled_wins: 0,
        total_modeled_pnl_sol: 0, costs_complete: 0, mints: new Set(),
        delayed: new Map(TARGET_DELAYS.map(ms => [ms, { delay_ms: ms, sample_count: 0,
          sum_modeled_pnl_sol: 0, modeled_wins: 0 }])) };
      groups.set(row.wallet, group);
    }
    group.observed_trades++;
    if (typeof row.mint === "string" && row.mint) group.mints.add(row.mint);
    if (row.status !== "CLOSED") { if (row.status === "OPEN") group.open_trades++; continue; }
    group.closed_trades++;
    if (isFiniteNumber(row.net_pnl_sol)) {
      const net = val(row.net_pnl_sol);
      group.closed_with_pnl++;
      group.total_modeled_pnl_sol += net;
      if (net > 0) group.modeled_wins++;
    }
    if (row.cost_model_status === "COMPLETE") group.costs_complete++;
    const analyzed = reportsById.get(key);
    if (!analyzed || !Array.isArray(analyzed.points)) continue;
    for (const ms of TARGET_DELAYS) {
      const point = analyzed.points.find(p => p?.delay_ms === ms &&
        p.status === "CURVE_EXIT_REPLAY_SCENARIO" && isFiniteNumber(p.approximate_pnl_sol));
      if (!point) continue;
      const item = group.delayed.get(ms), pnl = val(point.approximate_pnl_sol);
      item.sample_count++; item.sum_modeled_pnl_sol += pnl;
      if (pnl > 0) item.modeled_wins++;
    }
  }
  return [...groups.values()].map(g => {
    const reasons = [];
    if (g.closed_trades < MIN_CLOSED_TRADES) reasons.push("INSUFFICIENT_CLOSED_TRADES");
    if (g.mints.size < MIN_DISTINCT_MINTS) reasons.push("INSUFFICIENT_TOKEN_DIVERSITY");
    if (g.closed_with_pnl < g.closed_trades) reasons.push("MISSING_TRADE_PNL");
    if (g.costs_complete < g.closed_trades) reasons.push("INCOMPLETE_COSTS");
    for (const ms of TARGET_DELAYS) {
      if (g.delayed.get(ms).sample_count < MIN_DELAY_SAMPLES) {
        reasons.push("INSUFFICIENT_DELAY_" + ms + "MS");
      }
    }
    const results = Object.fromEntries(TARGET_DELAYS.map(ms => {
      const d = g.delayed.get(ms);
      return [String(ms) + "ms", {
        delay_ms: ms, sample_count: d.sample_count,
        total_modeled_pnl_sol: d.sample_count ? d.sum_modeled_pnl_sol : null,
        mean_modeled_pnl_sol: d.sample_count ? d.sum_modeled_pnl_sol / d.sample_count : null,
        win_rate_pct: d.sample_count ? d.modeled_wins / d.sample_count * 100 : null,
      }];
    }));
    return {
      wallet:g.wallet, observed_trades:g.observed_trades, open_trades:g.open_trades,
      closed_trades:g.closed_trades, closed_with_pnl:g.closed_with_pnl,
      distinct_mints:g.mints.size, costs_complete:g.costs_complete,
      modeled_pnl_sol:g.closed_with_pnl ? g.total_modeled_pnl_sol : null,
      modeled_win_rate_pct:g.closed_with_pnl ? g.modeled_wins/g.closed_with_pnl * 100 : null,
      delayed_exit_revaluation:results,
      evaluation_status:reasons.length ? "NOT_QUALIFIED_FOR_REVIEW" : "MANUAL_RESEARCH_REVIEW_ONLY",
      evidence_gaps:reasons,
      automatically_approved:false,
      note:"SHADOW-only. Cost model and original-exit-tick replay require independent validation. No automatic wallet promotion.",
    };
  }).sort((a,b) => b.closed_trades - a.closed_trades || b.observed_trades - a.observed_trades || a.wallet.localeCompare(b.wallet));
}
