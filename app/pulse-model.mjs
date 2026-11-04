// Pure view models for the mobile Pulse app. No DOM, no network: every
// number shown on screen is computed here, so it can be tested offline.
export const MAIN_STRATEGY = "PULSE_RULES";
export const MAIN_DELAY_MS = 1000;
export const MIN_TRADES_FOR_RANK = 5;
export const LIVE_STALE_MS = 10 * 60 * 1000;

const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// ---------- formatting (pt-BR) ----------
export function fmtMoney(sol, solUsd, { compact = false } = {}) {
  const s = num(sol);
  if (s === null) return "—";
  const usd = num(solUsd);
  const v = usd ? s * usd : s;
  const eps = usd ? 0.005 : 0.0000005; // below half a cent (or ~0 SOL) shows unsigned
  const sign = v >= eps ? "+" : v <= -eps ? "−" : "";
  const d = compact && Math.abs(v) >= 10 ? 0 : 2; // small boxes: "US$ 12" instead of "US$ 12,00"
  const abs = Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  return usd ? `${sign}US$ ${abs}` : `${sign}${Math.abs(s).toLocaleString("pt-BR", { maximumFractionDigits: 4 })} SOL`;
}
export function fmtPct(v, digits = 1) {
  const n = num(v);
  if (n === null) return "—";
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return sign + Math.abs(n).toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + "%";
}
export function fmtRate(v) {
  const n = num(v);
  return n === null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + "%";
}
export function shortAddress(a) {
  const s = String(a ?? "");
  return s.length > 10 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
}
export function ago(iso, nowMs) {
  const t = Date.parse(iso ?? "");
  if (!Number.isFinite(t)) return "nunca";
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return `há ${d} ${d === 1 ? "dia" : "dias"}`;
}
export function tone(v) {
  const n = num(v);
  return n === null ? "neutral" : n > 0 ? "up" : n < 0 ? "down" : "neutral";
}

// ---------- ranking ----------
const CATEGORY_TAG = { A: "Seguindo · categoria A", B: "Seguindo · categoria B", C: "Observando · categoria C",
  BLOCKED: "Bloqueada" };

function row(entry, { strategy = MAIN_STRATEGY, delay = MAIN_DELAY_MS, days }) {
  return (entry?.rows ?? []).find(r => r.strategy === strategy && r.delay_ms === delay && r.window_days === days) ?? null;
}

export function rankingModel(data, period, { followed = [] } = {}) {
  const byAddress = new Map(followed.map(w => [w.address, w]));
  const days = period === "week" ? 7 : 30;
  const entries = Object.values(data?.wallets ?? {});
  const items = [];
  for (const e of entries) {
    let r = row(e, { days }), when = e.analyzed_at, solUsd = e.sol_usd;
    if (period === "all") {
      // Best 30-day result ever recorded for this wallet (hall of fame).
      const best = (e.history ?? []).filter(h => num(h.net_sol) !== null && num(h.priced) >= MIN_TRADES_FOR_RANK)
        .sort((a, b) => b.net_sol - a.net_sol)[0];
      if (best) { r = { ...r, ...best }; when = best.analyzed_at; solUsd = best.sol_usd ?? solUsd; }
    }
    if (!r) continue;
    const f = byAddress.get(e.address);
    items.push({
      address: e.address, short: shortAddress(e.address),
      tag: f ? (f.enabled === false ? "Pausada" : CATEGORY_TAG[f.category] ?? "Seguindo")
        : e.discovery?.hits ? `Descoberta · comprou cedo em ${e.discovery.hits} moedas que graduaram` : "Ainda não seguida",
      enough: num(r.priced) >= MIN_TRADES_FOR_RANK,
      net_sol: num(r.net_sol), result: fmtMoney(r.net_sol, solUsd), tone: tone(r.net_sol),
      winRate: fmtRate(r.win_rate_pct), trades: String(num(r.priced) ?? 0),
      drawdown: fmtMoney(num(r.max_drawdown_sol) ? -r.max_drawdown_sol : 0, solUsd, { compact: true }),
      analyzedAt: when
    });
  }
  items.sort((a, b) => (b.enough - a.enough) || ((b.net_sol ?? -Infinity) - (a.net_sol ?? -Infinity)));
  return items.map((it, i) => ({ ...it, rank: i + 1 }));
}

export function walletDetailModel(entry, days) {
  if (!entry) return null;
  const solUsd = entry.sol_usd;
  const main = row(entry, { days });
  const mirror = row(entry, { strategy: "MIRROR_LEADER", days });
  const delayRows = (entry.rows ?? []).filter(r => r.strategy === MAIN_STRATEGY && r.window_days === days)
    .sort((a, b) => a.delay_ms - b.delay_ms);
  const maxAbs = Math.max(0.000000001, ...delayRows.map(r => Math.abs(num(r.net_sol) ?? 0)));
  return {
    address: entry.address, short: shortAddress(entry.address), days,
    stakeLabel: entry.stake_usd ? `US$ ${Number(entry.stake_usd).toLocaleString("pt-BR")}` : `${entry.stake_sol} SOL`,
    result: main ? fmtMoney(main.net_sol, solUsd) : "—", tone: tone(main?.net_sol),
    returnPct: main ? fmtPct(main.return_on_stake_pct) : "—",
    winRate: main ? fmtRate(main.win_rate_pct) : "—",
    trades: main ? String(main.priced) : "—",
    unknown: main && num(main.unknown) ? `${main.unknown} ${main.unknown === 1 ? "operação ficou" : "operações ficaram"} sem preço (a moeda saiu da curva) e não contam como ganho` : null,
    drawdown: fmtMoney(main && num(main.max_drawdown_sol) ? -main.max_drawdown_sol : 0, solUsd, { compact: true }),
    best: main ? fmtPct(main.best_trade_pct) : "—",
    rules: main ? fmtMoney(main.net_sol, solUsd) : "—", rulesTone: tone(main?.net_sol),
    mirror: mirror ? fmtMoney(mirror.net_sol, solUsd) : "—", mirrorTone: tone(mirror?.net_sol),
    delays: delayRows.map(r => ({
      label: r.delay_ms === 0 ? "0 s" : `${(r.delay_ms / 1000).toLocaleString("pt-BR")} s`,
      value: fmtMoney(r.net_sol, solUsd, { compact: true }), tone: tone(r.net_sol), main: r.delay_ms === MAIN_DELAY_MS,
      heightPct: Math.max(4, Math.round(Math.abs(num(r.net_sol) ?? 0) / maxAbs * 100))
    })),
    analyzedAt: entry.analyzed_at,
    coverage: coverageLabel(entry),
    lowData: !main || num(main.priced) < MIN_TRADES_FOR_RANK
  };
}

// How much history the backtest really covered. Very active wallets hit the
// buy cap in minutes, so "30 dias" rows can describe only a short stretch.
export function coverageLabel(entry) {
  const since = Date.parse(entry?.coverage_since ?? ""), at = Date.parse(entry?.analyzed_at ?? "");
  if (!Number.isFinite(since)) return null;
  const n = entry.buys_backtested ? `${entry.buys_backtested} compras` : "compras";
  const span = Number.isFinite(at) ? (at - since) / 1000 : Infinity;
  if (span < 3600) return `${n} dos últimos ${Math.max(1, Math.round(span / 60))} min antes da análise`;
  if (span < 2 * 86400) return `${n} das últimas ${Math.round(span / 3600)} h antes da análise`;
  return `${n} desde ${new Date(since).toLocaleDateString("pt-BR")}`;
}

// ---------- live ----------
const SKIP_PT = {
  WALLET_OBSERVE_ONLY: "Só observando (categoria C)", NOT_BUY: "Foi uma venda", DUPLICATE: "Repetido",
  EVENT_TOO_OLD: "Chegou atrasado", WALLET_DISABLED: "Carteira pausada", WALLET_NOT_WATCHED: "Carteira não seguida"
};
export function liveModel({ signals = [], lastEventAt = null, passToday = null, skipToday = null }, nowMs) {
  const lastMs = Date.parse(lastEventAt ?? "");
  const capturing = Number.isFinite(lastMs) && nowMs - lastMs < LIVE_STALE_MS;
  return {
    capturing,
    statusTitle: capturing ? "Recebendo sinais" : "Sem sinais recentes",
    statusDetail: Number.isFinite(lastMs) ? `Último sinal ${ago(lastEventAt, nowMs)}` : "Nenhum sinal recebido ainda",
    passToday: passToday ?? "—", skipToday: skipToday ?? "—",
    decisions: signals.slice(0, 20).map(s => ({
      kind: s.decision === "PASS" ? "pass" : "skip",
      title: s.decision === "PASS" ? "Sinal aprovado" : `Pulou: ${SKIP_PT[s.skip_reason] ?? (s.skip_reason || "motivo não informado").toLowerCase()}`,
      detail: `${shortAddress(s.wallet)} · moeda ${shortAddress(s.mint)}`,
      when: ago(s.decision_ts, nowMs)
    }))
  };
}

// ---------- results ----------
const EXIT_PT = { TAKE_PROFIT: "Alvo atingido", HARD_STOP: "Stop", TRAILING: "Trailing", TIME_STOP: "Tempo esgotado",
  MAX_HOLD: "Tempo máximo", LEADER_SOLD_IN_PROFIT: "Líder vendeu no lucro" };
export function resultsModel(trades = []) {
  const closed = trades.filter(t => t.status === "CLOSED");
  const known = closed.filter(t => num(t.net_pnl_sol) !== null);
  const total = known.reduce((a, t) => a + Number(t.net_pnl_sol), 0);
  const wins = known.filter(t => Number(t.net_pnl_sol) > 0).length;
  return {
    total: fmtMoney(total, null), totalTone: tone(total), count: closed.length,
    wins: String(wins), losses: String(known.length - wins), unknown: String(closed.length - known.length),
    open: String(trades.filter(t => t.status === "OPEN").length),
    list: closed.slice(0, 30).map(t => {
      const stake = num(t.shadow_stake_sol), net = num(t.net_pnl_sol);
      return { mint: shortAddress(t.mint), reason: EXIT_PT[t.exit_reason] ?? (t.exit_reason || "—"),
        hold: num(t.hold_ms) !== null ? `${Math.round(t.hold_ms / 1000)} s` : "—",
        pct: stake && net !== null ? fmtPct(net / stake * 100) : "—", value: fmtMoney(net, null), tone: tone(net) };
    })
  };
}

// Wallet list pasted by the owner (any separator). Public addresses only.
export const MAX_PASTED_WALLETS = 25;
export function parseWalletList(text, already = []) {
  const known = new Set(already), seen = new Set(), valid = [], invalid = [];
  for (const raw of String(text ?? "").split(/[\s,;]+/).filter(Boolean)) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw)) { invalid.push(raw); continue; }
    if (seen.has(raw) || known.has(raw)) continue;
    seen.add(raw); valid.push(raw);
  }
  return { valid: valid.slice(0, MAX_PASTED_WALLETS), invalid, overflow: Math.max(0, valid.length - MAX_PASTED_WALLETS) };
}

// ---------- painel (home) ----------
// Robot's simulated trades (DRY_RUN executor) + the wallets it copies.
export const DRY_RUN_QUOTE_METHOD = "DRY_RUN_EXECUTOR_V1";
const STATE_PT = { B: "Copiando", A: "Copiando", C: "Só observando" };

export function painelModel({ trades = [], followed = [], lastEventAt = null, solUsd = null, stakeSol = 0.01 }, nowMs) {
  const midnight = new Date(nowMs); midnight.setHours(0, 0, 0, 0);
  const closed = trades.filter(t => t.status === "CLOSED");
  const known = closed.filter(t => num(t.net_pnl_sol) !== null);
  const sum = list => list.reduce((a, t) => a + Number(t.net_pnl_sol), 0);
  const today = known.filter(t => Date.parse(t.exit_ts ?? t.created_at ?? "") >= midnight.getTime());
  const wins = known.filter(t => Number(t.net_pnl_sol) > 0).length;
  const active = followed.filter(w => w.enabled !== false && w.category !== "BLOCKED");
  const copying = active.filter(w => w.category === "B" || w.category === "A");
  const byWallet = new Map();
  for (const t of known) {
    const w = byWallet.get(t.wallet) ?? { n: 0, net: 0, wins: 0 };
    w.n++; w.net += Number(t.net_pnl_sol); if (Number(t.net_pnl_sol) > 0) w.wins++;
    byWallet.set(t.wallet, w);
  }
  const usd = num(solUsd);
  return {
    today: fmtMoney(sum(today), usd), todayTone: tone(sum(today)),
    todayCount: String(closed.filter(t => Date.parse(t.exit_ts ?? t.created_at ?? "") >= midnight.getTime()).length),
    total: fmtMoney(sum(known), usd, { compact: true }), totalTone: tone(sum(known)),
    count: closed.length, winRate: known.length ? fmtRate(wins / known.length * 100) : "—",
    stake: usd ? `${stakeSol.toLocaleString("pt-BR")} SOL (≈ US$ ${(stakeSol * usd).toLocaleString("pt-BR", { maximumFractionDigits: 2 })})`
      : `${stakeSol.toLocaleString("pt-BR")} SOL`,
    copyingCount: copying.length,
    statusOn: copying.length > 0,
    statusTitle: copying.length ? `Copiando ${copying.length} ${copying.length === 1 ? "carteira" : "carteiras"}`
      : "Nenhuma carteira sendo copiada",
    statusDetail: copying.length ? `Último movimento de big player: ${ago(lastEventAt, nowMs)}`
      : "Cole abaixo as carteiras dos big players para o robô começar.",
    wallets: active.map(w => {
      const r = byWallet.get(w.address);
      return { address: w.address, short: shortAddress(w.address), alias: w.alias && !["lista", "ranking"].includes(w.alias) ? w.alias : "",
        state: STATE_PT[w.category] ?? w.category, copying: w.category === "B" || w.category === "A",
        result: r ? fmtMoney(r.net, usd, { compact: true }) : "—", tone: tone(r?.net),
        detail: r ? `${r.n} ${r.n === 1 ? "operação" : "operações"} · ${r.wins} no lucro` : "sem operações ainda" };
    }).sort((a, b) => b.copying - a.copying),
    feed: closed.slice(0, 30).map(t => {
      const stake = num(t.shadow_stake_sol), net = num(t.net_pnl_sol);
      return { mint: shortAddress(t.mint), wallet: shortAddress(t.wallet),
        reason: EXIT_PT[t.exit_reason] ?? (t.exit_reason === "SELL_ROUTE_LOST" || t.exit_reason === "MAX_HOLD_NO_ROUTE"
          ? "Sem comprador para vender" : t.exit_reason || "—"),
        hold: num(t.hold_ms) !== null ? `${Math.round(t.hold_ms / 1000)} s` : "—",
        pct: stake && net !== null ? fmtPct(net / stake * 100) : "—",
        value: net === null ? "resultado desconhecido" : fmtMoney(net, usd), tone: tone(net),
        when: ago(t.exit_ts ?? t.created_at, nowMs) };
    })
  };
}
