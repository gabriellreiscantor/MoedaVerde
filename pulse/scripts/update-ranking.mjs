#!/usr/bin/env node
// Merge a backtest.json (from backtest-wallet.mjs) into the app's ranking.json.
// Usage: node pulse/scripts/update-ranking.mjs <backtest.json> <ranking.json>
import { readFile, writeFile } from "node:fs/promises";

export const RANKING_VERSION = "PULSE_RANKING_V1";
const HISTORY_CAP = 20;
const KEEP = ["strategy", "delay_ms", "window_days", "priced", "unknown", "wins", "losses", "win_rate_pct",
  "net_sol", "max_drawdown_sol", "return_on_stake_pct", "avg_trade_pct", "best_trade_pct", "worst_trade_pct"];

export function mergeRanking(existing, backtest, nowIso, discovery = null) {
  const out = existing && existing.version === RANKING_VERSION ? structuredClone(existing)
    : { version: RANKING_VERSION, wallets: {} };
  out.wallets ??= {};
  let merged = 0;
  for (const r of backtest?.results ?? []) {
    if (r.error || !r.matrix?.rows?.length || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.wallet ?? "")) continue;
    const rows = r.matrix.rows.map(row => Object.fromEntries(KEEP.map(k => [k, row[k] ?? null])));
    const main30 = rows.find(x => x.strategy === "PULSE_RULES" && x.delay_ms === 1000 && x.window_days === 30)
      ?? rows.filter(x => x.strategy === "PULSE_RULES" && x.delay_ms === 1000).sort((a, b) => b.window_days - a.window_days)[0];
    const prev = out.wallets[r.wallet];
    const history = [...(prev?.history ?? [])];
    if (main30) history.push({ ...main30, analyzed_at: nowIso, sol_usd: backtest.solUsd ?? null });
    const since = r.fetchStats?.covered_since_ts;
    out.wallets[r.wallet] = {
      address: r.wallet, analyzed_at: nowIso,
      stake_sol: r.matrix.stake_sol ?? backtest.stakeSol ?? null,
      stake_usd: backtest.args?.stakeUsd ?? null, sol_usd: backtest.solUsd ?? null,
      coverage_since: Number.isFinite(since) ? new Date(since * 1000).toISOString() : null,
      buys_backtested: r.fetchStats?.buys_backtested ?? null,
      rows, history: history.slice(-HISTORY_CAP),
      ...(prev?.discovery ? { discovery: prev.discovery } : {})
    };
    merged++;
  }
  // Why the discovery picked a wallet (shown in the app).
  for (const c of discovery?.checked ?? []) {
    const w = out.wallets[c.wallet];
    if (!w) continue;
    w.discovery = { hits: c.hits, avg_position: c.avgPosition, avg_seconds_after_create: c.avgSecondsAfterCreate,
      avg_sol: c.avgSol, tx_per_hour: c.activity?.txPerHour ?? null, found_at: nowIso };
  }
  out.updated_at = nowIso;
  if (backtest?.args?.stakeUsd) out.stake_usd = backtest.args.stakeUsd;
  return { ranking: out, merged };
}

async function main() {
  const [src, dest, discoveryPath] = process.argv.slice(2);
  if (!src || !dest) { console.error("usage: update-ranking.mjs <backtest.json> <ranking.json> [discovery.json]"); process.exit(2); }
  const backtest = JSON.parse(await readFile(src, "utf8"));
  const discovery = discoveryPath ? JSON.parse(await readFile(discoveryPath, "utf8")) : null;
  let existing = null;
  try { existing = JSON.parse(await readFile(dest, "utf8")); } catch {}
  const { ranking, merged } = mergeRanking(existing, backtest, new Date().toISOString(), discovery);
  await writeFile(dest, JSON.stringify(ranking, null, 1) + "\n");
  console.log(JSON.stringify({ status: "RANKING_UPDATED", merged, wallets: Object.keys(ranking.wallets).length }));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
