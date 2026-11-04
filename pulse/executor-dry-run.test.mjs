import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseExecutorConfig, DEFAULT_SOLANA_RPC_URL } from "./src/executor/dry-run-config.mjs";
import { assessMintAccount, MintSafetyChecker, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM }
  from "./src/executor/mint-safety.mjs";
import { JupiterQuoteClient, WSOL } from "./src/executor/jupiter-quote-client.mjs";
import { preQuoteGate, entryDecision, openPosition, markPosition, closePosition, entryFeatures }
  from "./src/executor/dry-run-rules.mjs";
import { DryRunExecutor } from "./src/executor/dry-run-executor.mjs";
import { inspectObserverDeployment } from "./src/observer-service.mjs";

const MINT = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const KEY_ENV = { PULSE_EXECUTOR_MODE: "dry_run", PULSE_JUPITER_API_KEY: "fixture-not-a-secret" };
const cfg = (env = {}) => parseExecutorConfig({ ...KEY_ENV, ...env }).config;

const mintValue = (info = {}, owner = SPL_TOKEN_PROGRAM) => ({
  owner, data: { parsed: { type: "mint", info: { isInitialized: true, decimals: 6,
    freezeAuthority: null, mintAuthority: null, supply: "1000", ...info } } }
});
const v2Body = (inputMint, outputMint, amount, outAmount, extra = {}) => ({
  inputMint, outputMint, inAmount: String(amount), outAmount: String(outAmount),
  otherAmountThreshold: String(outAmount), router: "metis", swapMode: "ExactIn",
  slippageBps: 50, priceImpact: 0.4, transaction: null, ...extra
});
const okQuote = (out, { at = 1000, impact = 0.4 } = {}) => ({ ok: true, startedAt: at, finishedAt: at + 50,
  latencyMs: 50, quote: { status: "V2_QUOTE_INDICATIVE", out_raw: String(out), min_out_raw: String(out),
    router: "metis", price_impact_percentage_points: impact } });
const event = (over = {}) => ({ provider: "pumpdev", signature: "sig-" + Math.random(), wallet: WALLET,
  mint: MINT, side: "BUY", solAmount: 2, receivedTsMs: 1000, sourceToReceivedMs: 100,
  raw: { marketCapSol: 40, vSolInBondingCurve: 35 }, ...over });

// ---------- configuration ----------
test("executor is OFF by default and rejects unknown modes such as live", () => {
  assert.equal(parseExecutorConfig({}).mode, "off");
  const live = parseExecutorConfig({ PULSE_EXECUTOR_MODE: "live" });
  assert.equal(live.mode, "off");
  assert.deepEqual(live.errors, ["EXECUTOR_MODE_UNSUPPORTED"]);
});

test("dry_run requires a Jupiter key, a live feed and sane limits", () => {
  assert.ok(parseExecutorConfig({ PULSE_EXECUTOR_MODE: "dry_run" }).errors.includes("EXECUTOR_JUPITER_KEY_REQUIRED"));
  assert.ok(parseExecutorConfig(KEY_ENV, { mock: true }).errors.includes("EXECUTOR_DRY_RUN_REQUIRES_LIVE_FEED"));
  assert.ok(parseExecutorConfig({ ...KEY_ENV, PULSE_EXECUTOR_STAKE_SOL: "5" }).errors
    .includes("PULSE_EXECUTOR_STAKE_SOL_INVALID"));
  assert.ok(parseExecutorConfig({ ...KEY_ENV, PULSE_SOLANA_RPC_URL: "http://insecure" }).errors
    .includes("PULSE_SOLANA_RPC_URL_INVALID"));
  const ok = parseExecutorConfig(KEY_ENV, { eventLogPath: "/data/pulse-events.jsonl" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.config.stakeLamports, 10000000n);
  assert.equal(ok.config.rpcUrl, DEFAULT_SOLANA_RPC_URL);
  assert.equal(ok.config.journalPath, "/data/pulse-dry-run.jsonl");
});

test("deployment check blocks misconfigured executor and reports the quote-only mode", () => {
  const base = { PULSE_PROVIDER: "pumpdev", PULSE_CONTINUOUS_SHADOW_ENABLED: "true",
    PULSE_REQUIRE_REMOTE_PERSISTENCE: "false" };
  assert.equal(inspectObserverDeployment(base).executor_mode, "OFF");
  const noKey = inspectObserverDeployment({ ...base, PULSE_EXECUTOR_MODE: "dry_run" });
  assert.equal(noKey.ready_to_start, false);
  assert.ok(noKey.blockers.includes("EXECUTOR_JUPITER_KEY_REQUIRED"));
  const ready = inspectObserverDeployment({ ...base, ...KEY_ENV });
  assert.equal(ready.ready_to_start, true);
  assert.equal(ready.executor_mode, "DRY_RUN_QUOTE_ONLY");
  assert.equal(ready.real_orders_enabled, false);
  assert.ok(!JSON.stringify(ready).includes("fixture-not-a-secret"));
});

// ---------- mint safety ----------
test("mint safety flags freeze, mint authority, transfer fees and unknown extensions", () => {
  assert.equal(assessMintAccount(mintValue()).status, "NO_RISK_DETECTED");
  assert.equal(assessMintAccount(null).reason, "MINT_ACCOUNT_NOT_FOUND");
  assert.equal(assessMintAccount(mintValue({ freezeAuthority: WALLET })).reason, "FREEZE_AUTHORITY_PRESENT");
  assert.equal(assessMintAccount(mintValue({ mintAuthority: WALLET })).reason, "MINT_AUTHORITY_PRESENT");
  assert.equal(assessMintAccount({ ...mintValue(), owner: WALLET }).reason, "MINT_OWNER_NOT_TOKEN_PROGRAM");
  const t22 = ext => mintValue({ extensions: ext }, TOKEN_2022_PROGRAM);
  assert.equal(assessMintAccount(t22([{ extension: "metadataPointer" }, { extension: "tokenMetadata" }])).status,
    "NO_RISK_DETECTED");
  assert.equal(assessMintAccount(t22([{ extension: "transferFeeConfig", state: {
    newerTransferFee: { transferFeeBasisPoints: 500 }, olderTransferFee: { transferFeeBasisPoints: 0 } } }])).reason,
    "TRANSFER_FEE_ACTIVE");
  assert.equal(assessMintAccount(t22([{ extension: "transferFeeConfig", state: {
    transferFeeConfigAuthority: WALLET, newerTransferFee: { transferFeeBasisPoints: 0 },
    olderTransferFee: { transferFeeBasisPoints: 0 } } }])).reason, "TRANSFER_FEE_CAN_BE_RAISED");
  assert.equal(assessMintAccount(t22([{ extension: "permanentDelegate" }])).reason, "PERMANENT_DELEGATE_PRESENT");
  assert.equal(assessMintAccount(t22([{ extension: "somethingNew" }])).reason, "UNKNOWN_TOKEN_EXTENSION");
});

test("mint safety RPC failures are UNVERIFIED, results are cached", async () => {
  let calls = 0;
  const failing = new MintSafetyChecker({ rpcUrl: DEFAULT_SOLANA_RPC_URL,
    fetchImpl: async () => { calls++; throw new Error("down"); } });
  assert.equal((await failing.check(MINT)).status, "UNVERIFIED");
  const good = new MintSafetyChecker({ rpcUrl: DEFAULT_SOLANA_RPC_URL, fetchImpl: async (_u, init) => {
    calls++;
    const body = JSON.parse(init.body);
    assert.equal(body.method, "getAccountInfo");
    return { ok: true, json: async () => ({ result: { value: mintValue() } }) };
  } });
  assert.equal((await good.check(MINT)).status, "NO_RISK_DETECTED");
  assert.equal((await good.check(MINT)).status, "NO_RISK_DETECTED");
  assert.equal(calls, 2);
  assert.equal(good.stats.cache_hits, 1);
});

// ---------- Jupiter quote-only client ----------
test("Jupiter client is quote-only, rate limited and rejects responses carrying a transaction", async () => {
  const urls = [];
  let clock = 0;
  const sleeps = [];
  const client = new JupiterQuoteClient({ apiKey: "k", minIntervalMs: 1000, now: () => clock,
    sleep: async ms => { sleeps.push(ms); clock += ms; },
    fetchImpl: async (url, init) => {
      urls.push(url);
      assert.equal(init.headers["x-api-key"], "k");
      const u = new URL(url);
      if (u.searchParams.get("amount") === "777") return { ok: true, json: async () =>
        v2Body(WSOL, MINT, 777, 5, { transaction: "AAAA" }) };
      if (u.searchParams.get("amount") === "429") return { ok: false, status: 429 };
      return { ok: true, json: async () => v2Body(u.searchParams.get("inputMint"),
        u.searchParams.get("outputMint"), u.searchParams.get("amount"), 123456) };
    } });
  const buy = await client.buyQuote(MINT, 10000000n);
  assert.equal(buy.ok, true);
  assert.equal(buy.quote.out_raw, "123456");
  const sell = await client.sellQuote(MINT, "123456");
  assert.equal(sell.ok, true);
  assert.deepEqual(sleeps, [1000]);
  assert.equal((await client.buyQuote(MINT, 777n)).status, "V2_QUOTE_ONLY_CONTRACT_VIOLATION");
  assert.equal((await client.buyQuote(MINT, 429n)).status, "V2_PROVIDER_RATE_LIMITED");
  for (const url of urls) assert.equal(new URL(url).searchParams.has("taker"), false);
});

// ---------- rules ----------
test("pre-quote gate rejects old events, full books, repeated mints and small caps", () => {
  const c = cfg({ PULSE_EXECUTOR_MIN_MARKET_CAP_SOL: "30" });
  const g = (e, o = {}) => preQuoteGate({ event: e, config: c, nowMs: 1500, openCount: 0, mintOpen: false, ...o });
  assert.equal(g(event()), null);
  assert.equal(g(event({ side: "SELL" })), "NOT_BUY");
  assert.equal(g(event({ receivedTsMs: undefined })), "EVENT_TIMESTAMP_MISSING");
  assert.equal(g(event({ sourceToReceivedMs: 5000 })), "EVENT_TOO_OLD");
  assert.equal(g(event(), { openCount: 3 }), "MAX_OPEN_POSITIONS");
  assert.equal(g(event(), { mintOpen: true }), "MINT_ALREADY_OPEN");
  assert.equal(g(event({ raw: { marketCapSol: 10 } })), "MARKET_CAP_BELOW_MIN");
});

test("entry requires safe mint, a sell route, low impact and a bounded round trip", () => {
  const c = cfg();
  const safe = { status: "NO_RISK_DETECTED" };
  const d = o => entryDecision({ config: c, safety: safe, buy: okQuote(5000), sell: okQuote(9800000), nowMs: 1100, ...o });
  assert.equal(d({ safety: { status: "UNSAFE", reason: "FREEZE_AUTHORITY_PRESENT" } }).reason, "FREEZE_AUTHORITY_PRESENT");
  assert.equal(d({ sell: { ok: false, status: "V2_ROUTE_OR_INPUT_REJECTED" } }).reason,
    "NO_SELL_ROUTE_V2_ROUTE_OR_INPUT_REJECTED");
  assert.equal(d({ buy: okQuote(5000, { impact: 7 }) }).reason, "PRICE_IMPACT_TOO_HIGH");
  assert.equal(d({ sell: okQuote(9000000) }).reason, "ROUNDTRIP_LOSS_TOO_HIGH");
  assert.equal(d({ nowMs: 9000 }).reason, "QUOTE_STALE");
  const ok = d();
  assert.equal(ok.decision, "WOULD_BUY");
  // 9.8M back on 10M stake minus 2 x (5000 + 100000) network cost = -4.1%
  assert.equal(ok.roundtrip_pct, -4.1);
});

test("exits follow Exit V2 thresholds on real sell quotes; a lost route is UNKNOWN", () => {
  const c = cfg();
  const fresh = () => openPosition({ id: "p", event: event(), config: c, buy: okQuote(5000),
    features: {}, roundtripPct: -2, nowMs: 1100 });
  const stake = 10000000, cost = 210000;
  const at = pct => okQuote(Math.round(stake + cost + stake * pct / 100));

  let p = fresh();
  assert.equal(markPosition(p, at(-9), c, 2000).exit_reason, "HARD_STOP");
  p = fresh();
  assert.equal(markPosition(p, at(13), c, 2000).exit_reason, "TAKE_PROFIT");
  p = fresh();
  assert.equal(markPosition(p, at(7), c, 2000).exit_reason, null);
  assert.equal(markPosition(p, at(3.5), c, 3000).exit_reason, "TRAILING");
  p = fresh(); p.leader_sold = true;
  assert.equal(markPosition(p, at(1), c, 2000).exit_reason, "LEADER_SOLD_IN_PROFIT");
  p = fresh();
  assert.equal(markPosition(p, at(1), c, 1150 + 20000).exit_reason, "TIME_STOP");

  p = fresh();
  markPosition(p, at(5), c, 2000);
  for (let i = 0; i < 2; i++) assert.equal(markPosition(p, { ok: false }, c, 3000).exit_reason, null);
  assert.equal(markPosition(p, { ok: false }, c, 3000).exit_reason, "SELL_ROUTE_LOST");
  closePosition(p, "SELL_ROUTE_LOST", 3000);
  assert.equal(p.outcome, "UNKNOWN");
  assert.equal(p.modeled_pct, null);
  assert.equal(p.last_known_pct, 5);
  assert.equal(p.signed, false);
  assert.equal(p.broadcast, false);
});

test("features capture what a future model needs to learn from outcomes", () => {
  const f = entryFeatures({ event: event(), buy: okQuote(5), sell: okQuote(6),
    safety: { status: "NO_RISK_DETECTED", decimals: 6, token2022: true }, nowMs: 1600, openCount: 1 });
  for (const k of ["wallet", "mint", "leader_sol", "market_cap_sol", "v_sol_in_curve", "event_age_ms",
    "buy_quote_latency_ms", "price_impact_pct", "mint_safety", "token_decimals", "open_positions"])
    assert.ok(k in f, k);
  assert.equal(f.event_age_ms, 700);
});

// ---------- executor end to end with fakes ----------
function harness({ sellOut = [9900000, 11500000], safety = { status: "NO_RISK_DETECTED", decimals: 6 } } = {}) {
  let clock = 1000;
  const written = [];
  const sells = [...sellOut];
  const quotes = {
    buyQuote: async () => okQuote(5000, { at: clock }),
    sellQuote: async () => { const out = sells.length > 1 ? sells.shift() : sells[0]; return okQuote(out, { at: clock }); },
    stats: {}
  };
  const ex = new DryRunExecutor({ config: cfg(), quotes, safety: { check: async () => safety, stats: {} },
    journal: { write: async (kind, rec) => { written.push({ kind, rec: structuredClone(rec) }); },
      flush: async () => {}, stats: {} },
    now: () => clock, setTimer: () => 1, clearTimer: () => {}, newId: () => "pos-1" });
  return { ex, written, advance: ms => { clock += ms; } };
}

test("PASS becomes a DRY_RUN position, exits on take profit and is journaled", async () => {
  const { ex, written, advance } = harness();
  await ex.onEvent(event({ signature: "s1" }), { decision: "PASS" });
  assert.equal(ex.snapshot().would_buy, 1);
  assert.equal(ex.snapshot().open, 1);
  advance(1000);
  await ex.tick();
  const closed = written.find(w => w.kind === "position_closed").rec;
  assert.equal(closed.exit_reason, "TAKE_PROFIT");
  assert.equal(closed.outcome, "WIN");
  assert.equal(closed.signed, false);
  assert.equal(closed.broadcast, false);
  const snap = ex.snapshot();
  assert.equal(snap.closed, 1);
  assert.equal(snap.wins, 1);
  assert.equal(snap.real_orders_enabled, false);
  assert.ok(snap.modeled_net_sol > 0);
});

test("executor ignores SKIP signals and duplicates, and tracks leader sells", async () => {
  const { ex, written } = harness({ sellOut: [9900000] });
  await ex.onEvent(event({ signature: "x" }), { decision: "SKIP" });
  assert.equal(ex.snapshot().evaluated, 0);
  await ex.onEvent(event({ signature: "d" }), { decision: "PASS" });
  await ex.onEvent(event({ signature: "d" }), { decision: "PASS" });
  assert.equal(ex.snapshot().evaluated, 1);
  await ex.onEvent(event({ signature: "z", side: "SELL" }), { decision: "SKIP" });
  assert.equal([...ex.positions.values()][0].leader_sold, true);
  await ex.onEvent(event({ signature: "e" }), { decision: "PASS" });
  assert.equal(written.at(-1).rec.reason, "MINT_ALREADY_OPEN");
});

test("unsafe mints are skipped before any quote is spent", async () => {
  let quoted = 0;
  const { ex, written } = harness({ safety: { status: "UNSAFE", reason: "FREEZE_AUTHORITY_PRESENT" } });
  ex.quotes.buyQuote = async () => { quoted++; return okQuote(1); };
  await ex.onEvent(event({ signature: "u" }), { decision: "PASS" });
  assert.equal(quoted, 0);
  assert.equal(written.at(-1).rec.reason, "FREEZE_AUTHORITY_PRESENT");
});

test("shutdown journals open positions as UNKNOWN and stops", async () => {
  const { ex, written } = harness({ sellOut: [9900000] });
  await ex.onEvent(event({ signature: "s" }), { decision: "PASS" });
  await ex.close();
  assert.equal(written.at(-1).kind, "position_open_at_shutdown");
  assert.equal(written.at(-1).rec.outcome, "UNKNOWN");
  assert.equal(ex.positions.size, 0);
});

// ---------- structural guarantee ----------
test("executor source cannot sign, hold keys or broadcast", () => {
  const dir = new URL("./src/executor/", import.meta.url);
  for (const name of readdirSync(dir)) {
    const code = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(code, /sendTransaction|sendRawTransaction|signTransaction|\.sign\s*\(|Keypair|secretKey|privateKey|PRIVATE_KEY/i, name);
    assert.doesNotMatch(code, /["']taker["']|taker\s*:/, name);
    assert.doesNotMatch(code, /@solana\/web3\.js/, name);
  }
});

test("closed DRY_RUN positions are published as CLOSED simulated rows, never open ones", async () => {
  const { dryRunTradeRow, DryRunTradePublisher, DRY_RUN_QUOTE_METHOD } = await import("./src/executor/dry-run-remote.mjs");
  const p = { signal_signature: "sig1", wallet: "W", mint: "M", stake_lamports: "10000000", tokens_raw: "350000000000",
    event_received_ms: 1000, opened_at_ms: 1200, entry_ts_ms: 1500, closed_at_ms: 61500, hold_ms: 60000,
    exit_reason: "TAKE_PROFIT", modeled_net_lamports: "1500000", modeled_pct: 15, mfe_pct: 18, mae_pct: -2,
    outcome: "WIN", rule_version: "v", last_mark_ms: 61000 };
  const row = dryRunTradeRow(p, "u1");
  assert.equal(row.status, "CLOSED");
  assert.equal(row.quote_method, DRY_RUN_QUOTE_METHOD);
  assert.equal(row.shadow_stake_sol, 0.01);
  assert.equal(row.net_pnl_sol, 0.0015);
  assert.equal(row.entry_delay_ms, 500);
  assert.equal(row.metadata.real_pnl, false);
  assert.equal(dryRunTradeRow({ ...p, modeled_net_lamports: null, outcome: "UNKNOWN" }, "u1").net_pnl_sol, null);
  const calls = [];
  const pub = new DryRunTradePublisher({ supabaseUrl: "https://x.supabase.co", supabaseBackendKey: "sb_secret_x", userId: "u1",
    sleep: async () => {}, fetchImpl: async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { ok: calls.length > 1, status: 503 }; } });
  assert.equal(await pub.publish(p), true, "retries a 5xx");
  assert.match(calls[0][0], /pulse_shadow_trades\?on_conflict=user_id,signal_signature/);
  assert.equal(calls[1][1][0].status, "CLOSED");
  assert.equal(await new DryRunTradePublisher({}).publish(p), false, "disabled without Supabase config");
});
