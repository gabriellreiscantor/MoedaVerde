// Pure entry and exit rules for the DRY_RUN executor. No I/O here, so every
// rule is unit-testable and the same code can later gate a reviewed executor.
import { EXIT_V2_RULES } from "../../../supabase/functions/pulse-exit-window/exit-engine-v2.mjs";

export const DRY_RUN_RULE_VERSION = "DRY_RUN_V1";
export const EXIT_RULES = EXIT_V2_RULES; // frozen thresholds, not fitted to data
export const BASE_FEE_LAMPORTS = 5000n;

const big = x => (typeof x === "string" && /^[0-9]+$/.test(x) ? BigInt(x) : null);
const pctOf = (delta, base) => Number((delta * 1000000n) / base) / 10000; // 4 decimals

// Network fees we would pay for one transaction (not including ATA rent,
// which is recoverable capital and tracked separately).
export function txCostLamports(config) {
  return BASE_FEE_LAMPORTS + BigInt(config.priorityFeeLamports);
}

export function eventAgeMs(event, nowMs) {
  const processing = Number.isFinite(event?.receivedTsMs) ? Math.max(0, nowMs - event.receivedTsMs) : null;
  if (processing === null) return null;
  const source = Number.isFinite(event?.sourceToReceivedMs) ? event.sourceToReceivedMs : 0;
  return processing + source;
}

// Features recorded with every decision so a model can learn from outcomes later.
export function entryFeatures({ event, buy, sell, safety, nowMs, openCount }) {
  const raw = event?.raw ?? {};
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    wallet: event?.wallet ?? null,
    mint: event?.mint ?? null,
    signal_signature: event?.signature ?? null,
    leader_sol: num(event?.solAmount),
    market_cap_sol: num(raw.marketCapSol),
    v_sol_in_curve: num(raw.vSolInBondingCurve),
    pool: event?.pool ?? null,
    event_age_ms: eventAgeMs(event, nowMs),
    source_to_received_ms: num(event?.sourceToReceivedMs),
    buy_quote_latency_ms: buy?.latencyMs ?? null,
    sell_quote_latency_ms: sell?.latencyMs ?? null,
    price_impact_pct: buy?.ok ? buy.quote.price_impact_percentage_points : null,
    buy_router: buy?.ok ? buy.quote.router : null,
    sell_router: sell?.ok ? sell.quote.router : null,
    mint_safety: safety?.status ?? null,
    token_decimals: safety?.decimals ?? null,
    token2022: safety?.token2022 ?? null,
    open_positions: openCount
  };
}

// Pre-quote checks: cheap, run before spending any provider request.
export function preQuoteGate({ event, config, nowMs, openCount, mintOpen }) {
  if (event?.side !== "BUY") return "NOT_BUY";
  const age = eventAgeMs(event, nowMs);
  if (age === null) return "EVENT_TIMESTAMP_MISSING";
  if (age > config.maxEventAgeMs) return "EVENT_TOO_OLD";
  if (openCount >= config.maxOpenPositions) return "MAX_OPEN_POSITIONS";
  if (mintOpen) return "MINT_ALREADY_OPEN";
  const mcap = Number(event?.raw?.marketCapSol);
  if (config.minMarketCapSol > 0 && (!Number.isFinite(mcap) || mcap < config.minMarketCapSol))
    return "MARKET_CAP_BELOW_MIN";
  return null;
}

// Full entry decision once safety and both quotes are in hand.
// The SELL quote of the bought amount is required: no sell route = no buy
// (honeypot protection), and the immediate round trip bounds our cost.
export function entryDecision({ config, safety, buy, sell, nowMs }) {
  if (safety?.status !== "NO_RISK_DETECTED") return { decision: "SKIP", reason: safety?.reason ?? "MINT_SAFETY_UNKNOWN" };
  if (!buy?.ok) return { decision: "SKIP", reason: "BUY_QUOTE_" + (buy?.status ?? "MISSING") };
  if (!sell?.ok) return { decision: "SKIP", reason: "NO_SELL_ROUTE_" + (sell?.status ?? "MISSING") };
  if (nowMs - buy.startedAt > config.maxQuoteAgeMs || sell.finishedAt - buy.startedAt > config.maxQuoteAgeMs)
    return { decision: "SKIP", reason: "QUOTE_STALE" };
  const impact = buy.quote.price_impact_percentage_points;
  if (impact !== null && Math.abs(impact) > config.maxPriceImpactPct)
    return { decision: "SKIP", reason: "PRICE_IMPACT_TOO_HIGH" };
  const stake = config.stakeLamports;
  const back = big(sell.quote.out_raw);
  if (back === null || stake <= 0n) return { decision: "SKIP", reason: "ROUNDTRIP_UNMEASURABLE" };
  const roundtripNet = back - stake - 2n * txCostLamports(config);
  const roundtripPct = pctOf(roundtripNet, stake);
  if (roundtripPct < -config.maxRoundtripLossPct)
    return { decision: "SKIP", reason: "ROUNDTRIP_LOSS_TOO_HIGH", roundtrip_pct: roundtripPct };
  return { decision: "WOULD_BUY", reason: null, roundtrip_pct: roundtripPct,
    price_impact_unknown: impact === null };
}

export function openPosition({ id, event, config, buy, features, roundtripPct, nowMs }) {
  return {
    id, mode: "DRY_RUN", rule_version: DRY_RUN_RULE_VERSION, status: "OPEN",
    wallet: event.wallet, mint: event.mint, signal_signature: event.signature,
    event_received_ms: Number.isFinite(event.receivedTsMs) ? event.receivedTsMs : null,
    stake_lamports: config.stakeLamports.toString(),
    tokens_raw: buy.quote.out_raw, min_tokens_raw: buy.quote.min_out_raw,
    entry_ts_ms: buy.finishedAt, opened_at_ms: nowMs,
    entry_roundtrip_pct: roundtripPct, features,
    est_network_cost_lamports: (2n * txCostLamports(config)).toString(),
    mfe_pct: null, mae_pct: null, marks: 0, last_pct: null, last_mark_ms: null,
    sell_failures: 0, leader_sold: false,
    // Hard guarantees of this mode, recorded on every position.
    signed: false, broadcast: false, fill_verified: false, real_pnl: false
  };
}

// Mark an open position with a fresh SELL quote and decide whether to exit.
export function markPosition(position, sell, config, nowMs) {
  if (position.status !== "OPEN") return { exit_reason: null, valid: false };
  const age = nowMs - position.entry_ts_ms;
  if (!sell?.ok) {
    position.sell_failures++;
    if (position.sell_failures >= config.sellRouteFailuresToAbandon)
      return { exit_reason: "SELL_ROUTE_LOST", valid: false };
    if (age >= config.maxHoldMs) return { exit_reason: "MAX_HOLD_NO_ROUTE", valid: false };
    return { exit_reason: null, valid: false };
  }
  position.sell_failures = 0;
  const back = big(sell.quote.out_raw);
  const stake = BigInt(position.stake_lamports);
  const net = back - stake - BigInt(position.est_network_cost_lamports);
  const pct = pctOf(net, stake);
  position.marks++;
  position.last_pct = pct; position.last_net_lamports = net.toString();
  position.last_mark_ms = nowMs;
  position.mfe_pct = position.mfe_pct === null ? pct : Math.max(position.mfe_pct, pct);
  position.mae_pct = position.mae_pct === null ? pct : Math.min(position.mae_pct, pct);
  const r = EXIT_RULES;
  let reason = null;
  if (pct <= r.hardStopPct) reason = "HARD_STOP";
  else if (pct >= r.takeProfitPct) reason = "TAKE_PROFIT";
  else if (position.mfe_pct >= r.trailingActivationPct && pct <= position.mfe_pct - r.trailingGivebackPct)
    reason = "TRAILING";
  else if (position.leader_sold && pct > 0) reason = "LEADER_SOLD_IN_PROFIT";
  else if (age >= r.timeStopMs && pct < r.timeStopMinNetPct) reason = "TIME_STOP";
  else if (age >= config.maxHoldMs) reason = "MAX_HOLD";
  return { exit_reason: reason, valid: true, pct };
}

export function closePosition(position, reason, nowMs) {
  position.status = "CLOSED";
  position.exit_reason = reason;
  position.closed_at_ms = nowMs;
  position.hold_ms = nowMs - position.entry_ts_ms;
  // P/L comes only from a sell quote taken at the exit decision. When the sell
  // route is lost the outcome is UNKNOWN (likely a heavy loss), never the last
  // good mark.
  const routeLost = reason === "SELL_ROUTE_LOST" || reason === "MAX_HOLD_NO_ROUTE";
  const known = !routeLost && position.last_mark_ms !== null;
  position.modeled_net_lamports = known ? position.last_net_lamports : null;
  position.modeled_pct = known ? position.last_pct : null;
  position.last_known_pct = position.last_pct;
  position.outcome = known ? (BigInt(position.last_net_lamports) > 0n ? "WIN" : "LOSS") : "UNKNOWN";
  return position;
}
