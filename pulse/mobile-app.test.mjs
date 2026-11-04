import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankingModel, walletDetailModel, liveModel, resultsModel, fmtMoney, fmtPct, ago, MIN_TRADES_FOR_RANK }
  from "../app/pulse-model.mjs";
import { quantStatusModel, quantResultsModel, quantModelsModel, validateQuantSettings, fmtBrl } from "../app/quant-model.mjs";
import { mergeRanking } from "./scripts/update-ranking.mjs";

const A = "9qz7cWBqYBP2TnGfzMmxX64G4PQip7HtogjPBBnMhWpw";
const B = "BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
const C = "4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1";
const r = (strategy, delay_ms, window_days, net_sol, priced = 10, extra = {}) => ({ strategy, delay_ms, window_days,
  net_sol, priced, unknown: 0, wins: 6, losses: 4, win_rate_pct: 60, max_drawdown_sol: 0.05, return_on_stake_pct: 20,
  best_trade_pct: 30, worst_trade_pct: -9, ...extra });
const entry = (address, nets, extra = {}) => ({ address, analyzed_at: "2026-11-03T20:00:00Z", stake_usd: 50, sol_usd: 200,
  stake_sol: 0.25, rows: [
    r("PULSE_RULES", 1000, 7, nets.week, nets.priced ?? 10), r("PULSE_RULES", 1000, 30, nets.month, nets.priced ?? 10),
    r("PULSE_RULES", 0, 30, nets.month + 0.2), r("PULSE_RULES", 2000, 30, nets.month - 0.3),
    r("MIRROR_LEADER", 1000, 30, nets.mirror ?? 0)], history: nets.history ?? [], ...extra });

test("money and percent formatting is pt-BR with explicit signs", () => {
  assert.equal(fmtMoney(0.5, 200), "+US$ 100,00");
  assert.equal(fmtMoney(-0.0125, 200), "−US$ 2,50");
  assert.equal(fmtMoney(0, 200), "US$ 0,00");
  assert.equal(fmtMoney(null, 200), "—");
  assert.equal(fmtPct(12.345), "+12,3%");
  assert.equal(fmtPct(-8), "−8,0%");
  assert.equal(ago("2026-11-03T20:00:00Z", Date.parse("2026-11-03T20:00:30Z")), "há 30 s");
  assert.equal(ago("2026-10-23T18:00:00Z", Date.parse("2026-11-03T18:00:00Z")), "há 11 dias");
});

test("ranking orders by result, puts thin samples last and tags followed wallets", () => {
  const data = { wallets: {
    [A]: entry(A, { week: 0.1, month: 0.4 }),
    [B]: entry(B, { week: 0.3, month: -0.2 }),
    [C]: entry(C, { week: 2, month: 3, priced: MIN_TRADES_FOR_RANK - 1 }) } };
  const week = rankingModel(data, "week", { followed: [{ address: A, category: "B", enabled: true }] });
  assert.deepEqual(week.map(w => w.address), [B, A, C]);
  assert.equal(week[2].enough, false);
  assert.equal(week[1].tag, "Seguindo · categoria B");
  assert.equal(week[0].tag, "Ainda não seguida");
  assert.equal(week[0].result, "+US$ 60,00");
  assert.equal(week[0].tone, "up");
  const month = rankingModel(data, "month");
  assert.deepEqual(month.map(w => w.address), [A, B, C]);
  assert.equal(month[1].tone, "down");
});

test("'Sempre' ranks the best 30-day result ever recorded", () => {
  const data = { wallets: {
    [A]: entry(A, { week: 0, month: 0.1, history: [{ net_sol: 0.9, priced: 12, analyzed_at: "2026-10-01T00:00:00Z", sol_usd: 150 },
      { net_sol: 0.1, priced: 12, analyzed_at: "2026-11-03T00:00:00Z" }] }),
    [B]: entry(B, { week: 0, month: 0.5, history: [{ net_sol: 0.5, priced: 12, analyzed_at: "2026-11-03T00:00:00Z" }] }) } };
  const all = rankingModel(data, "all");
  assert.deepEqual(all.map(w => w.address), [A, B]);
  assert.equal(all[0].result, "+US$ 135,00");
  assert.equal(all[0].analyzedAt, "2026-10-01T00:00:00Z");
});

test("wallet detail compares exits and shows what delay costs", () => {
  const m = walletDetailModel(entry(A, { week: 0.1, month: 0.4, mirror: -0.1 }), 30);
  assert.equal(m.result, "+US$ 80,00");
  assert.equal(m.rules, "+US$ 80,00");
  assert.equal(m.mirror, "−US$ 20,00");
  assert.deepEqual(m.delays.map(d => d.label), ["0 s", "1 s", "2 s"]);
  assert.equal(m.delays.find(d => d.main).label, "1 s");
  assert.equal(Math.max(...m.delays.map(d => d.heightPct)), 100);
  assert.equal(m.lowData, false);
  assert.equal(m.drawdown, "−US$ 10");
  assert.equal(m.trades, "10");
  assert.equal(walletDetailModel(undefined, 30), null);
  assert.equal(walletDetailModel(entry(A, { week: 0, month: 0 }), 15).result, "—");
});

test("live view says plainly when no signal arrived recently", () => {
  const now = Date.parse("2026-11-03T22:00:00Z");
  const stale = liveModel({ signals: [{ decision: "SKIP", skip_reason: "WALLET_OBSERVE_ONLY", wallet: A, mint: B,
    decision_ts: "2026-10-23T18:01:26Z" }], lastEventAt: "2026-10-23T18:01:26Z", passToday: 0, skipToday: 0 }, now);
  assert.equal(stale.capturing, false);
  assert.equal(stale.statusTitle, "Sem sinais recentes");
  assert.equal(stale.statusDetail, "Último sinal há 11 dias");
  assert.equal(stale.decisions[0].title, "Pulou: Só observando (categoria C)");
  const fresh = liveModel({ signals: [{ decision: "PASS", wallet: A, mint: B, decision_ts: "2026-11-03T21:59:00Z" }],
    lastEventAt: "2026-11-03T21:59:00Z" }, now);
  assert.equal(fresh.capturing, true);
  assert.equal(fresh.decisions[0].title, "Sinal aprovado");
});

test("results count unknown outcomes separately and never as wins", () => {
  const m = resultsModel([
    { status: "CLOSED", mint: A, shadow_stake_sol: 0.1, net_pnl_sol: 0.012, exit_reason: "TAKE_PROFIT", hold_ms: 4000 },
    { status: "CLOSED", mint: B, shadow_stake_sol: 0.1, net_pnl_sol: -0.008, exit_reason: "HARD_STOP", hold_ms: 9000 },
    { status: "CLOSED", mint: C, shadow_stake_sol: 0.1, net_pnl_sol: null, exit_reason: "X" },
    { status: "OPEN", mint: C }]);
  assert.equal(m.count, 3);
  assert.equal(m.wins, "1"); assert.equal(m.losses, "1"); assert.equal(m.unknown, "1"); assert.equal(m.open, "1");
  assert.equal(m.total, "+0,004 SOL");
  assert.equal(m.list[0].pct, "+12,0%");
  assert.equal(m.list[0].reason, "Alvo atingido");
});

test("ranking merge keeps history, skips failures and rejects bad addresses", () => {
  const bt = (net, wallet = A) => ({ solUsd: 200, stakeSol: 0.25, args: { stakeUsd: 50 }, results: [
    { wallet, matrix: { stake_sol: 0.25, rows: [r("PULSE_RULES", 1000, 30, net), r("PULSE_RULES", 1000, 7, net / 2)] },
      fetchStats: { covered_since_ts: 1761955200, buys_backtested: 30 } },
    { wallet: B, error: "RPC_FAILED" },
    { wallet: "../../etc", matrix: { rows: [r("PULSE_RULES", 1000, 30, 1)] } }] });
  let { ranking, merged } = mergeRanking(null, bt(0.4), "2026-11-03T20:00:00Z");
  assert.equal(merged, 1);
  assert.deepEqual(Object.keys(ranking.wallets), [A]);
  assert.equal(ranking.wallets[A].coverage_since, "2025-11-01T00:00:00.000Z");
  for (let i = 0; i < 25; i++) ({ ranking } = mergeRanking(ranking, bt(0.1 * i), `2026-11-04T00:00:${String(i).padStart(2, "0")}Z`));
  assert.equal(ranking.wallets[A].history.length, 20);
  assert.equal(ranking.stake_usd, 50);
  const model = rankingModel(ranking, "month");
  assert.equal(model[0].address, A);
});

test("app writes only the owner's wallet list and Quant risk limits, never orders", () => {
  const read = f => readFileSync(new URL("../app/" + f, import.meta.url), "utf8");
  for (const f of ["app.js", "pulse-ui.js", "quant-ui.js"]) {
    const js = read(f);
    assert.doesNotMatch(js, /sendTransaction|signTransaction|Keypair|privateKey|service_role|\.delete\(|\.rpc\(|mv_commands|operating_enabled:\s*true/, f);
  }
  const writes = ["pulse-ui.js", "quant-ui.js"].flatMap(f =>
    [...read(f).matchAll(/from\("([a-z_]+)"\)\s*\.(insert|update|upsert)/g)].map(m => m[1]));
  assert.deepEqual([...new Set(writes)].sort(), ["mv_settings", "pulse_wallets"]);
  assert.match(read("pulse-ui.js"), /category: "C"/); // following never enables simulated entries by itself
  assert.doesNotMatch(read("quant-ui.js"), /operating_mode:|operating_enabled:/); // engine is started only in /web/
  const html = read("index.html");
  assert.match(html, /rel="manifest"/);
  assert.match(html, /viewport-fit=cover/);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.name, "MoedaVerde");
  const root = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(root, /url=\/app\/#inicio/);
  // Absolute paths: the app must load the same from /app/, /app or a mistyped /app/app/.
  assert.doesNotMatch(html, /(href|src)="\.\//);
  assert.match(html, /src="\/app\/app\.js"/);
  assert.match(read("app.js"), /from "\/web\/config\.js"/);
  assert.match(read("pulse-ui.js"), /new URL\("\.\/data\/ranking\.json", import\.meta\.url\)/);
  assert.equal(manifest.start_url, "/app/#inicio");
  const wf = readFileSync(new URL("../.github/workflows/pulse-wallet-backtest.yml", import.meta.url), "utf8");
  assert.match(wf, /git add app\/data\/ranking\.json/);
  assert.doesNotMatch(wf, /git add -A|git add \./);
});

test("Quant status says when the Agent is offline and maps decisions to Portuguese", () => {
  const now = Date.parse("2026-11-03T22:00:00Z");
  const m = quantStatusModel({ settings: { operating_enabled: true, operating_mode: "DEMO_AUTO" },
    installations: [{ label: "PC", active: true, last_seen_at: "2026-11-03T21:58:30Z" }],
    decisions: [{ decision: "BLOCKED", symbol: "EUR/USD", direction: "BUY", probability: 0.58, block_reason: "LOW_PROBABILITY",
      created_at: "2026-11-03T21:59:00Z" }, { decision: "EXECUTED_DEMO", symbol: "BTC/USD", direction: "SELL", created_at: "2026-11-03T21:50:00Z" }] }, now);
  assert.equal(m.online, true);
  assert.equal(m.modeLabel, "Automático na DEMO");
  assert.equal(m.decisions[0].title, "Bloqueado · EUR/USD");
  assert.equal(m.decisions[0].detail, "Compra · prob. 58% · low probability");
  assert.equal(m.decisions[1].kind, "pass");
  const off = quantStatusModel({ installations: [{ active: true, last_seen_at: "2026-10-07T10:00:00Z" }] }, now);
  assert.equal(off.online, false);
  assert.equal(off.agentTitle, "Agent offline");
  assert.equal(off.modeLabel, "Pausado");
  assert.equal(quantStatusModel({}, now).agentTitle, "Nenhum Agent instalado");
});

test("Quant results and model accuracy keep draws and thin samples honest", () => {
  const r = quantResultsModel([{ result: "WIN", pnl: 138.4, stake: 160, symbol: "EUR/USD", direction: "BUY" },
    { result: "LOSS", pnl: -160, stake: 160 }, { result: "DRAW", pnl: 0 }, { result: "ABERTA" }]);
  assert.equal(r.total, "−R$ 21,60");
  assert.equal(r.winRate, "50%");
  assert.equal(r.draws, "1");
  assert.equal(r.open, "1");
  assert.equal(r.list[0].value, "+R$ 138,40");
  assert.equal(fmtBrl(160, { signed: false }), "R$ 160,00");
  const outcomes = [...Array(30)].map((_, i) => ({ model_key: "mr", is_correct: i < 20 }))
    .concat([{ model_key: "kronos", is_correct: true }, { model_key: "kronos", is_correct: null }]);
  const models = quantModelsModel([{ model_key: "kronos", name: "Kronos" }, { model_key: "mr", name: "Mean reversion", slot: "champion" }], outcomes);
  assert.deepEqual(models.map(x => x.key), ["mr", "kronos"]);
  assert.equal(models[0].accuracy, "67%");
  assert.equal(models[1].enough, false);
  assert.equal(models[1].sample, 1);
});

test("Quant risk settings are validated with the panel's bounds", () => {
  const ok = validateQuantSettings({ daily_target: "100", daily_stop: "60", max_consecutive_losses: "3",
    max_trades_per_day: "12", min_probability: "0,62", min_margin: "12" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.row.min_probability, 0.62);
  const bad = validateQuantSettings({ daily_target: "-1", daily_stop: "x", max_consecutive_losses: "0",
    max_trades_per_day: "12", min_probability: "1.5", min_margin: "12" });
  assert.equal(bad.errors.length, 4);
});

test("coverage label tells when only minutes of history were tested", async () => {
  const { coverageLabel } = await import("../app/pulse-model.mjs");
  assert.equal(coverageLabel({ coverage_since: "2026-11-04T00:40:00Z", analyzed_at: "2026-11-04T00:43:37Z", buys_backtested: 60 }),
    "60 compras dos últimos 4 min antes da análise");
  assert.match(coverageLabel({ coverage_since: "2026-10-01T00:00:00Z", analyzed_at: "2026-11-04T00:00:00Z", buys_backtested: 12 }), /^12 compras desde /);
  assert.equal(coverageLabel({}), null);
});

test("auth callback never awaits Supabase work while supabase-js holds its lock", () => {
  const src = readFileSync(new URL("../app/app.js", import.meta.url), "utf8");
  const cb = src.slice(src.indexOf("sb.auth.onAuthStateChange("));
  const body = cb.slice(0, cb.indexOf("\n});"));
  assert.doesNotMatch(body.split("setTimeout(")[0], /await/, "work must be deferred with setTimeout");
  assert.match(body, /onAuthStateChange\(\(_event, s\) =>/, "callback must be synchronous");
});

test("pasted wallet list keeps valid new addresses only, capped at 25", async () => {
  const { parseWalletList } = await import("../app/pulse-model.mjs");
  const a = "BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s", b = "9qz7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaahWpw";
  const r = parseWalletList(`${a}, ${a}\n${b} lixo0O`, [b]);
  assert.deepEqual(r.valid, [a]);
  assert.deepEqual(r.invalid, ["lixo0O"]);
  const many = Array.from({ length: 30 }, (_, i) => "A".repeat(43) + "ABCDEFGHJKLMNPQRSTUVWXYZabcdef"[i]);
  assert.equal(parseWalletList(many.join(" ")).valid.length, 25);
});

test("painel shows today's simulated result, per-wallet results and the trade feed", async () => {
  const { painelModel } = await import("../app/pulse-model.mjs");
  const now = Date.parse("2026-11-04T20:00:00Z");
  const today = new Date(now - 3600e3).toISOString(), old = "2026-11-01T12:00:00Z";
  const A = "BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s";
  const m = painelModel({ solUsd: 100, lastEventAt: new Date(now - 120e3).toISOString(),
    followed: [{ address: A, category: "B", enabled: true }, { address: "C734yfHt9T8GmJw2gTuna4ia3GWtk7oyFw2teEMMQdqZ", category: "C", enabled: true }],
    trades: [
      { wallet: A, mint: "M1aaaaaaaaaa", status: "CLOSED", shadow_stake_sol: 0.01, net_pnl_sol: 0.002, exit_reason: "TAKE_PROFIT", hold_ms: 30000, exit_ts: today },
      { wallet: A, mint: "M2aaaaaaaaaa", status: "CLOSED", shadow_stake_sol: 0.01, net_pnl_sol: -0.001, exit_reason: "HARD_STOP", hold_ms: 20000, exit_ts: old },
      { wallet: A, mint: "M3aaaaaaaaaa", status: "CLOSED", shadow_stake_sol: 0.01, net_pnl_sol: null, exit_reason: "SELL_ROUTE_LOST", hold_ms: 9000, exit_ts: today }] }, now);
  assert.equal(m.today, "+US$ 0,20");
  assert.equal(m.todayCount, "2");
  assert.equal(m.winRate, "50%");
  assert.equal(m.statusTitle, "Copiando 1 carteira");
  assert.match(m.statusDetail, /há 2 min/);
  assert.equal(m.wallets[0].copying, true);
  assert.equal(m.wallets[0].result, "+US$ 0,10");
  assert.equal(m.wallets[1].state, "Só observando");
  assert.equal(m.feed[2].reason, "Sem comprador para vender");
  assert.equal(m.feed[2].value, "resultado desconhecido");
  const empty = painelModel({}, now);
  assert.equal(empty.statusOn, false);
  assert.match(empty.statusDetail, /Cole/);
});
