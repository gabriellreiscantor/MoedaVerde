// Copy-trade backtest on pump.fun bonding-curve history.
// Honest by construction: we enter AFTER the leader (delay in slots), pay the
// curve price of that moment plus fees and network cost, move the price with
// our own size, and exit with a sell delay too. Anything that cannot be priced
// (graduated curve, non-SOL quote) is UNKNOWN, never a win.
import { EXIT_V2_RULES } from "../../../supabase/functions/pulse-exit-window/exit-engine-v2.mjs";
import { buyOnCurve, sellOnCurve } from "./curve-math.mjs";
import { totalFeeBps, isSolQuoted } from "./pump-trade-event.mjs";

export const BACKTEST_VERSION = "PULSE_COPY_BACKTEST_V1";
export const STRATEGIES = Object.freeze(["PULSE_RULES", "MIRROR_LEADER"]);
export const SLOT_MS = 400;

export function defaultParams(over = {}) {
  return {
    stakeLamports: 10000000n, delayMs: 1000, strategy: "PULSE_RULES",
    networkCostLamports: 210000n, // 2 tx x (5000 base + 100000 priority), estimate
    maxHoldSec: 120, rules: EXIT_V2_RULES, slotMs: SLOT_MS, ...over
  };
}

const pct = (net, stake) => Number((net * 1000000n) / stake) / 10000;
const delaySlotsOf = p => (p.delayMs <= 0 ? 0 : Math.ceil(p.delayMs / p.slotMs));

// Index of the last event that lands within `delaySlots` after stream[i].
function landedIndex(stream, i, delaySlots) {
  let j = i;
  while (j + 1 < stream.length && stream[j + 1].slot <= stream[i].slot + delaySlots) j++;
  return j;
}

function graduatedBetween(stream, from, to) {
  for (let k = from; k <= to; k++) if (stream[k].realTokenReserves === 0n) return true;
  return false;
}

// Value (net of fees, network cost and stake) of selling our tokens at a state,
// with our own buy still reflected in the reserves.
function netAt(ev, pos, p) {
  const vTok = ev.virtualTokenReserves - pos.tokens;
  if (vTok <= 0n) return null;
  const s = sellOnCurve(pos.tokens, ev.virtualSolReserves + pos.solIn, vTok, totalFeeBps(ev));
  return s ? s.net - p.stakeLamports - p.networkCostLamports : null;
}

export function simulateCopy(leaderBuy, stream, wallet, params) {
  const p = params, base = { mint: leaderBuy.mint, leader_buy_signature: leaderBuy.signature,
    leader_buy_ts: leaderBuy.timestamp, strategy: p.strategy, delay_ms: p.delayMs,
    stake_lamports: p.stakeLamports.toString() };
  const skip = reason => ({ ...base, status: "SKIPPED", reason });
  const li = stream.findIndex(e => e.signature === leaderBuy.signature && e.seq === leaderBuy.seq);
  if (li < 0) return skip("LEADER_EVENT_NOT_IN_STREAM");
  const delaySlots = delaySlotsOf(p);
  const ei = landedIndex(stream, li, delaySlots);
  const entry = stream[ei];
  if (!isSolQuoted(entry)) return skip("NON_SOL_QUOTE");
  if (graduatedBetween(stream, li, ei)) return skip("CURVE_COMPLETE_BEFORE_ENTRY");
  const buy = buyOnCurve(p.stakeLamports, entry.virtualSolReserves, entry.virtualTokenReserves, totalFeeBps(entry));
  if (!buy) return skip("ENTRY_UNPRICEABLE");
  const pos = { tokens: buy.tokens, solIn: buy.solIn };
  const leaderPrice = leaderBuy.tokenAmount > 0n ? Number(leaderBuy.solAmount) / Number(leaderBuy.tokenAmount) : null;
  const ourPrice = Number(p.stakeLamports) / Number(buy.tokens);
  const result = { ...base, status: "TRADED", entry_ts: entry.timestamp, entry_slot: entry.slot,
    entry_delay_slots: delaySlots, entry_signature: entry.signature,
    tokens_raw: buy.tokens.toString(), entry_fee_bps: Number(totalFeeBps(entry)),
    price_vs_leader_pct: leaderPrice ? Math.round((ourPrice / leaderPrice - 1) * 10000) / 100 : null };

  const r = p.rules, stake = p.stakeLamports;
  let prevNet = netAt(entry, pos, p), mfe = null, mae = null;
  const close = (reason, idx, net, extra = {}) => {
    const known = net !== null && net !== undefined;
    const exitTs = extra.exit_ts ?? stream[idx].timestamp;
    return { ...result, exit_reason: reason, exit_ts: exitTs,
      exit_signature: stream[idx].signature, hold_sec: exitTs - entry.timestamp,
      net_lamports: known ? net.toString() : null, net_pct: known ? pct(net, stake) : null,
      outcome: known ? (net > 0n ? "WIN" : "LOSS") : "UNKNOWN",
      mfe_pct: mfe, mae_pct: mae, ...extra };
  };
  // Execute a sell decided at stream[i]: it lands `delaySlots` later.
  const sellFrom = (reason, i) => {
    const j = landedIndex(stream, i, delaySlots);
    if (graduatedBetween(stream, i, j)) return close("GRADUATED_BEFORE_SELL", j, null);
    return close(reason, j, netAt(stream[j], pos, p));
  };

  for (let i = ei + 1; i < stream.length; i++) {
    const e = stream[i], age = e.timestamp - entry.timestamp;
    if (p.strategy === "PULSE_RULES" && prevNet !== null) {
      // Time passed with no trades: the price during the gap was the previous state.
      const prevPct = pct(prevNet, stake);
      if (age >= p.maxHoldSec)
        return close("MAX_HOLD", i - 1, prevNet, { exit_ts: entry.timestamp + p.maxHoldSec });
      if (age * 1000 >= r.timeStopMs && prevPct < r.timeStopMinNetPct)
        return close("TIME_STOP", i - 1, prevNet,
          { exit_ts: Math.max(stream[i - 1].timestamp, entry.timestamp + Math.ceil(r.timeStopMs / 1000)) });
    }
    if (e.realTokenReserves === 0n) return close("GRADUATED_UNPRICED", i, null);
    const net = netAt(e, pos, p);
    if (net === null) return close("UNPRICEABLE", i, null);
    const cur = pct(net, stake);
    mfe = mfe === null ? cur : Math.max(mfe, cur);
    mae = mae === null ? cur : Math.min(mae, cur);
    prevNet = net;
    const leaderSold = e.user === wallet && !e.isBuy && e.mint === leaderBuy.mint;
    if (p.strategy === "MIRROR_LEADER") {
      if (leaderSold) return sellFrom("LEADER_SOLD", i);
      continue;
    }
    let reason = null;
    if (cur <= r.hardStopPct) reason = "HARD_STOP";
    else if (cur >= r.takeProfitPct) reason = "TAKE_PROFIT";
    else if (mfe >= r.trailingActivationPct && cur <= mfe - r.trailingGivebackPct) reason = "TRAILING";
    else if (leaderSold && cur > 0) reason = "LEADER_SOLD_IN_PROFIT";
    else if (age * 1000 >= r.timeStopMs && cur < r.timeStopMinNetPct) reason = "TIME_STOP";
    else if (age >= p.maxHoldSec) reason = "MAX_HOLD";
    if (reason) return sellFrom(reason, i);
  }
  // No more trades in the fetched history: mark to market at the last state.
  const last = stream.length - 1;
  return close("DATA_END", last, last > ei ? prevNet : netAt(entry, pos, p), { mark_to_market: true });
}

// Run every leader BUY (first buy per open position per mint) chronologically.
// `streams`: Map leader-buy signature -> chronological curve events of that mint.
export function backtestWallet({ wallet, leaderEvents, streams, missing = new Map(), params }) {
  const p = defaultParams(params);
  const buys = leaderEvents.filter(e => e.isBuy && e.user === wallet)
    .sort((a, b) => a.slot - b.slot || a.seq - b.seq);
  const openUntil = new Map();
  const trades = [];
  for (const b of buys) {
    if ((openUntil.get(b.mint) ?? -Infinity) >= b.timestamp) {
      trades.push({ mint: b.mint, leader_buy_signature: b.signature, leader_buy_ts: b.timestamp,
        status: "SKIPPED", reason: "ALREADY_IN_POSITION", strategy: p.strategy, delay_ms: p.delayMs });
      continue;
    }
    // Streams are keyed by leader BUY signature (a later re-buy of the same
    // mint may be covered by an earlier window or need its own).
    const stream = streams.get(b.signature);
    const t = stream ? simulateCopy(b, stream, wallet, p) :
      { mint: b.mint, leader_buy_signature: b.signature, leader_buy_ts: b.timestamp,
        status: "SKIPPED", reason: missing.get(b.signature) ?? "MINT_HISTORY_UNAVAILABLE",
        strategy: p.strategy, delay_ms: p.delayMs };
    if (t.status === "TRADED") openUntil.set(b.mint, t.exit_ts);
    trades.push(t);
  }
  return trades;
}

export function summarize(trades, { fromTs = -Infinity, stakeLamports } = {}) {
  const inWin = trades.filter(t => t.leader_buy_ts >= fromTs);
  const done = inWin.filter(t => t.status === "TRADED").sort((a, b) => a.entry_ts - b.entry_ts);
  const known = done.filter(t => t.outcome !== "UNKNOWN");
  const skipped = {};
  for (const t of inWin) if (t.status === "SKIPPED") skipped[t.reason] = (skipped[t.reason] ?? 0) + 1;
  let cum = 0n, peak = 0n, maxDd = 0n;
  for (const t of known) {
    cum += BigInt(t.net_lamports);
    if (cum > peak) peak = cum;
    if (peak - cum > maxDd) maxDd = peak - cum;
  }
  const wins = known.filter(t => t.outcome === "WIN").length;
  const pcts = known.map(t => t.net_pct);
  const exits = {};
  for (const t of done) exits[t.exit_reason] = (exits[t.exit_reason] ?? 0) + 1;
  const sol = l => Number(l) / 1e9;
  return {
    leader_buys: inWin.length, traded: done.length, priced: known.length, unknown: done.length - known.length,
    wins, losses: known.length - wins,
    win_rate_pct: known.length ? Math.round((wins / known.length) * 1000) / 10 : null,
    net_sol: sol(cum), max_drawdown_sol: sol(maxDd),
    stake_sol: stakeLamports ? sol(stakeLamports) : null,
    return_on_stake_pct: stakeLamports && known.length ? Math.round(Number(cum * 10000n / stakeLamports)) / 100 : null,
    avg_trade_pct: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 100) / 100 : null,
    best_trade_pct: pcts.length ? Math.max(...pcts) : null,
    worst_trade_pct: pcts.length ? Math.min(...pcts) : null,
    exit_reasons: exits, skipped
  };
}

// Full matrix: strategies x delays x windows, for one stake.
export function runMatrix({ wallet, leaderEvents, streams, missing, nowTs, windowsDays = [7, 15, 30],
  delaysMs = [0, 500, 1000, 2000], strategies = STRATEGIES, stakeLamports = 10000000n, base = {} }) {
  const rows = [];
  for (const strategy of strategies) for (const delayMs of delaysMs) {
    const trades = backtestWallet({ wallet, leaderEvents, streams, missing,
      params: { ...base, strategy, delayMs, stakeLamports } });
    for (const days of windowsDays)
      rows.push({ strategy, delay_ms: delayMs, window_days: days,
        ...summarize(trades, { fromTs: nowTs - days * 86400, stakeLamports }) });
  }
  return { version: BACKTEST_VERSION, wallet, generated_at_ts: nowTs,
    stake_sol: Number(stakeLamports) / 1e9, rows,
    caveats: [
      "Somente trades na curva do pump.fun cotados em SOL; moedas já graduadas ficam fora.",
      "Atraso em slots (~400 ms cada): entramos depois do líder e de quem negociou no mesmo intervalo.",
      "Custo de rede estimado; rent de conta de token é recuperável e não entra como custo.",
      "Resultado passado de simulação não garante resultado futuro."
    ] };
}
