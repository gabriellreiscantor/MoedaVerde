import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { decodeTradeEvent, extractTradeEvents, base58Encode, TRADE_EVENT_DISCRIMINATOR,
  WSOL_MINT, totalFeeBps, isSolQuoted } from "./src/backtest/pump-trade-event.mjs";
import { buyOnCurve, sellOnCurve } from "./src/backtest/curve-math.mjs";
import { simulateCopy, backtestWallet, summarize, runMatrix, defaultParams } from "./src/backtest/copy-backtest.mjs";
import { SolanaRpc, fetchMintWindow, fetchLeaderHistory } from "./src/backtest/rpc-history.mjs";
import { walletReport, fullReport } from "./src/backtest/report.mjs";
import { parseArgs } from "./scripts/backtest-wallet.mjs";

// ---------- fixtures ----------
const key = n => base58Encode(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? n : (i * 7 + n) % 256)));
const LEADER = key(11), OTHER = key(22), MINT = key(33), FEE_RECIP = key(44), CREATOR = key(55);
const keyBytes = k => { // decode our own fixture keys back to bytes
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n; for (const c of k) n = n * 58n + BigInt(A.indexOf(c));
  const out = new Uint8Array(32); for (let i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
};

function encodeEvent(ev, { layout = "QUOTE", quoteMint = WSOL_MINT } = {}) {
  const parts = [];
  const u64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); parts.push(b); };
  const i64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v), true); parts.push(b); };
  const pk = k => parts.push(keyBytes(k));
  const bool = v => parts.push(Uint8Array.of(v ? 1 : 0));
  const u32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); parts.push(b); };
  parts.push(TRADE_EVENT_DISCRIMINATOR);
  pk(ev.mint); u64(ev.solAmount); u64(ev.tokenAmount); bool(ev.isBuy); pk(ev.user); i64(ev.timestamp);
  u64(ev.virtualSolReserves); u64(ev.virtualTokenReserves); u64(ev.realSolReserves); u64(ev.realTokenReserves);
  if (layout !== "BASE") {
    pk(FEE_RECIP); u64(95); u64(0); pk(CREATOR); u64(30); u64(0);
    bool(true); u64(0); u64(0); u64(0); i64(0);
    const name = new TextEncoder().encode("buy"); u32(name.length); parts.push(name);
    bool(false); u64(0); u64(0); u64(0); u64(0);
    u32(1); pk(CREATOR); parts.push(Uint8Array.of(0x10, 0x27));
    pk(quoteMint); u64(0); u64(0); u64(0); u64(0); u64(0); u64(0); u64(0);
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// A synthetic pump.fun curve: every trade moves reserves like the real program.
function curve() {
  let vSol = 30000000000n, vTok = 1073000000000000n, slot = 1000, ts = 1700000000;
  const events = [];
  const trade = (user, isBuy, amount, { dSlot = 1, dTs = 1, graduate = false } = {}) => {
    slot += dSlot; ts += dTs;
    let solAmount, tokenAmount;
    if (isBuy) { tokenAmount = amount * vTok / (vSol + amount); solAmount = amount; vSol += amount; vTok -= tokenAmount; }
    else { solAmount = amount * vSol / (vTok + amount); tokenAmount = amount; vSol -= solAmount; vTok += amount; }
    const ev = { mint: MINT, solAmount, tokenAmount, isBuy, user, timestamp: ts,
      virtualSolReserves: vSol, virtualTokenReserves: vTok, realSolReserves: vSol - 30000000000n,
      realTokenReserves: graduate ? 0n : vTok - 279900000000000n, feeBps: 95n, creatorFeeBps: 30n,
      quoteMint: WSOL_MINT, signature: `sig${events.length}`, slot, seq: 0, rank: events.length };
    events.push(ev);
    return ev;
  };
  return { events, trade, tokensFor: sol => sol * vTok / (vSol + sol) };
}
const SOL = 1000000000n;

// ---------- decoding ----------
test("TradeEvent decodes the full IDL layout and the older short layout", () => {
  const ev = { mint: MINT, solAmount: 5n * SOL, tokenAmount: 123n, isBuy: true, user: LEADER, timestamp: 1700000000,
    virtualSolReserves: 35n * SOL, virtualTokenReserves: 900n, realSolReserves: 5n * SOL, realTokenReserves: 600n };
  const full = decodeTradeEvent(encodeEvent(ev));
  assert.equal(full.mint, MINT);
  assert.equal(full.user, LEADER);
  assert.equal(full.solAmount, 5n * SOL);
  assert.equal(full.isBuy, true);
  assert.equal(full.layout, "QUOTE");
  assert.equal(full.quoteMint, WSOL_MINT);
  assert.equal(totalFeeBps(full), 125n);
  assert.equal(isSolQuoted(full), true);
  const old = decodeTradeEvent(encodeEvent(ev, { layout: "BASE" }));
  assert.equal(old.layout, "BASE");
  assert.equal(old.feeBps, null);
  assert.equal(totalFeeBps(old), 125n);
  assert.equal(isSolQuoted(decodeTradeEvent(encodeEvent(ev, { quoteMint: OTHER }))), false);
  assert.equal(decodeTradeEvent(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9)), null);
});

test("events come from Program data logs; failed transactions are ignored", () => {
  const ev = { mint: MINT, solAmount: 1n, tokenAmount: 2n, isBuy: false, user: OTHER, timestamp: 5,
    virtualSolReserves: 3n, virtualTokenReserves: 4n, realSolReserves: 0n, realTokenReserves: 1n };
  const b64 = Buffer.from(encodeEvent(ev)).toString("base64");
  const tx = { slot: 77, blockTime: 9, transaction: { signatures: ["abc"] },
    meta: { err: null, logMessages: ["Program log: Instruction: Sell", "Program data: " + b64, "Program data: AAAA"] } };
  const out = extractTradeEvents(tx);
  assert.equal(out.length, 1);
  assert.equal(out[0].signature, "abc");
  assert.equal(out[0].slot, 77);
  assert.equal(extractTradeEvents({ ...tx, meta: { ...tx.meta, err: { x: 1 } } }).length, 0);
});

// ---------- curve math ----------
test("curve buy then immediate sell loses about both fees", () => {
  const b = buyOnCurve(SOL, 30n * SOL, 1073000000000000n, 125n);
  const s = sellOnCurve(b.tokens, 30n * SOL + b.solIn, 1073000000000000n - b.tokens, 125n);
  const lossPct = Number((SOL - s.net) * 10000n / SOL) / 100;
  assert.ok(lossPct > 2.4 && lossPct < 2.6, String(lossPct));
});

// ---------- simulation ----------
function pump() {
  const c = curve();
  const leaderBuy = c.trade(LEADER, true, 2n * SOL);
  for (let i = 0; i < 6; i++) c.trade(OTHER, true, 3n * SOL);
  c.trade(LEADER, false, leaderBuy.tokenAmount, { dTs: 5 });
  return { ...c, leaderBuy };
}

test("copying with less delay gets a better price; take profit closes the trade", () => {
  const { events, leaderBuy } = pump();
  const p = d => defaultParams({ stakeLamports: SOL / 4n, delayMs: d });
  const fast = simulateCopy(leaderBuy, events, LEADER, p(0));
  const slow = simulateCopy(leaderBuy, events, LEADER, p(2000));
  assert.equal(fast.status, "TRADED");
  assert.equal(fast.exit_reason, "TAKE_PROFIT");
  assert.equal(fast.outcome, "WIN");
  assert.ok(slow.price_vs_leader_pct > fast.price_vs_leader_pct);
  assert.ok(Number(slow.net_lamports) < Number(fast.net_lamports));
});

test("mirror strategy sells with the leader; a dump hits the hard stop", () => {
  const { events, leaderBuy } = pump();
  const m = simulateCopy(leaderBuy, events, LEADER, defaultParams({ stakeLamports: SOL / 4n, delayMs: 0, strategy: "MIRROR_LEADER" }));
  assert.equal(m.exit_reason, "LEADER_SOLD");
  const c = curve();
  const lb = c.trade(LEADER, true, 2n * SOL);
  c.trade(OTHER, false, c.tokensFor(4n * SOL));
  const d = simulateCopy(lb, c.events, LEADER, defaultParams({ stakeLamports: SOL / 4n, delayMs: 0 }));
  assert.equal(d.exit_reason, "HARD_STOP");
  assert.equal(d.outcome, "LOSS");
});

test("graduation during the position is UNKNOWN, never a win", () => {
  const c = curve();
  const lb = c.trade(LEADER, true, 2n * SOL);
  c.trade(OTHER, true, SOL / 10n);
  c.trade(OTHER, true, 50n * SOL, { graduate: true });
  const r = simulateCopy(lb, c.events, LEADER, defaultParams({ stakeLamports: SOL / 4n, delayMs: 0 }));
  assert.equal(r.outcome, "UNKNOWN");
  assert.equal(r.net_lamports, null);
});

test("quiet market exits on the time stop at the price during the gap", () => {
  const c = curve();
  const lb = c.trade(LEADER, true, 2n * SOL);
  c.trade(OTHER, true, SOL / 100n, { dTs: 30 });
  const r = simulateCopy(lb, c.events, LEADER, defaultParams({ stakeLamports: SOL / 4n, delayMs: 0 }));
  assert.equal(r.exit_reason, "TIME_STOP");
  assert.equal(r.exit_signature, lb.signature);
  assert.equal(r.hold_sec, 20);
});

test("summary computes win rate, net result and drawdown; re-buys while open are skipped", () => {
  const { events, leaderBuy } = pump();
  const rebuy = { ...events[1], user: LEADER, signature: "rebuy", timestamp: leaderBuy.timestamp };
  const streams = new Map([[leaderBuy.signature, events]]);
  const trades = backtestWallet({ wallet: LEADER, leaderEvents: [leaderBuy, rebuy], streams,
    params: { stakeLamports: SOL / 4n, delayMs: 0 } });
  assert.equal(trades[1].reason, "ALREADY_IN_POSITION");
  const fake = [
    { leader_buy_ts: 10, entry_ts: 10, status: "TRADED", outcome: "WIN", net_lamports: "300", net_pct: 3, exit_reason: "TAKE_PROFIT" },
    { leader_buy_ts: 11, entry_ts: 11, status: "TRADED", outcome: "LOSS", net_lamports: "-500", net_pct: -5, exit_reason: "HARD_STOP" },
    { leader_buy_ts: 12, entry_ts: 12, status: "TRADED", outcome: "UNKNOWN", net_lamports: null, net_pct: null, exit_reason: "GRADUATED_UNPRICED" },
    { leader_buy_ts: 13, status: "SKIPPED", reason: "MINT_TOO_ACTIVE" }];
  const s = summarize(fake, { stakeLamports: 10000n });
  assert.equal(s.priced, 2); assert.equal(s.unknown, 1); assert.equal(s.win_rate_pct, 50);
  assert.equal(s.net_sol, -200 / 1e9); assert.equal(s.max_drawdown_sol, 500 / 1e9);
  assert.deepEqual(s.skipped, { MINT_TOO_ACTIVE: 1 });
  const m = runMatrix({ wallet: LEADER, leaderEvents: [leaderBuy], streams, nowTs: leaderBuy.timestamp + 10,
    delaysMs: [0, 1000], stakeLamports: SOL / 4n });
  assert.equal(m.rows.length, 2 * 2 * 3);
  const md = walletReport(m, { solUsd: 150, stakeUsd: 37.5 });
  assert.match(md, /Regras do Pulse/);
  assert.match(md, /Espelhar o líder/);
  assert.match(md, /US\$/);
  assert.match(fullReport([md], { solUsd: 150 }), /não é lucro realizado/);
});

// ---------- RPC fetcher with a fake node ----------
function fakeRpc({ mintSigs, txs, leaderSigs = [] }) {
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    seen.push({ method, params });
    let result;
    if (method === "getSignaturesForAddress") result = params[0] === MINT ? mintSigs : leaderSigs;
    else result = txs.get(params[0]) ?? null;
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };
  return { rpc: new SolanaRpc({ url: "https://rpc.example", fetchImpl, sleep: async () => {} }), seen };
}
const txOf = ev => ({ slot: ev.slot, blockTime: ev.timestamp, transaction: { signatures: [ev.signature] },
  meta: { err: null, logMessages: ["Program data: " + Buffer.from(encodeEvent(ev)).toString("base64")] } });

test("mint window is bounded by a later leader tx and rebuilt in chronological order", async () => {
  const { events, leaderBuy } = pump();
  const after = events.slice(1);
  const txs = new Map(after.map(e => [e.signature, txOf(e)]));
  const { rpc, seen } = fakeRpc({ mintSigs: after.slice().reverse().map(e => ({ signature: e.signature, blockTime: e.timestamp, err: null })), txs });
  const leaderTxEvents = new Map([[leaderBuy.signature, extractTradeEvents(txOf(leaderBuy))]]);
  const later = [{ signature: "laterLeaderTx", blockTime: leaderBuy.timestamp + 1000 }];
  const w = await fetchMintWindow(rpc, MINT, { ...leaderBuy, seq: 0 }, leaderTxEvents, later);
  assert.equal(w.status, "OK");
  assert.deepEqual(w.stream.map(e => e.signature), events.map(e => e.signature));
  const sigCall = seen.find(s => s.method === "getSignaturesForAddress");
  assert.equal(sigCall.params[1].before, "laterLeaderTx");
  assert.equal(sigCall.params[1].until, leaderBuy.signature);
  const r = simulateCopy(w.stream[0], w.stream, LEADER, defaultParams({ stakeLamports: SOL / 4n, delayMs: 0 }));
  assert.equal(r.exit_reason, "TAKE_PROFIT");
});

test("too active mints are skipped instead of paging forever; leader history keeps only its own trades", async () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({ signature: "s" + i, blockTime: 1700000001, err: null }));
  const { rpc } = fakeRpc({ mintSigs: many, txs: new Map() });
  const w = await fetchMintWindow(rpc, MINT, { signature: "x", timestamp: 1700000000, seq: 0 }, new Map(), [], { maxSignatures: 500 });
  assert.equal(w.status, "MINT_TOO_ACTIVE");
  const { events } = pump();
  const txs = new Map(events.map(e => [e.signature, txOf(e)]));
  const leaderSigs = events.filter(e => e.user === LEADER).map(e => ({ signature: e.signature, blockTime: e.timestamp, err: null }));
  const { rpc: rpc2 } = fakeRpc({ mintSigs: [], txs, leaderSigs });
  const h = await fetchLeaderHistory(rpc2, LEADER, { sinceTs: 0 });
  assert.equal(h.leaderEvents.length, 2);
  assert.ok(h.leaderEvents.every(e => e.user === LEADER));
});

test("leader history stops reading once enough buys were found and reports coverage", async () => {
  const c = curve();
  for (let i = 0; i < 120; i++) c.trade(LEADER, true, SOL / 100n, { dTs: 60 });
  const txs = new Map(c.events.map(e => [e.signature, txOf(e)]));
  const leaderSigs = c.events.slice().reverse().map(e => ({ signature: e.signature, blockTime: e.timestamp, err: null }));
  const { rpc } = fakeRpc({ mintSigs: [], txs, leaderSigs });
  const h = await fetchLeaderHistory(rpc, LEADER, { sinceTs: 0, maxBuys: 10, chunk: 40 });
  assert.equal(h.stats.read, 40);
  assert.equal(h.stats.stopped_early, true);
  assert.equal(h.leaderEvents.length, 40);
  assert.equal(h.stats.covered_since_ts, c.events[80].timestamp);
  const late = await fetchLeaderHistory(rpc, LEADER, { sinceTs: 0, deadlineMs: 0 });
  assert.equal(late.stats.read, 0);
});

test("failed reads in a mint window are retried before giving up", async () => {
  const { events, leaderBuy } = pump();
  const after = events.slice(1);
  const txs = new Map(after.map(e => [e.signature, txOf(e)]));
  const failOnce = new Set([after[2].signature, after[4].signature]);
  let calls = 0;
  const fetchImpl = async (_u, init) => {
    const { method, params } = JSON.parse(init.body);
    calls++;
    if (method === "getSignaturesForAddress")
      return { ok: true, json: async () => ({ result: after.slice().reverse().map(e => ({ signature: e.signature, blockTime: e.timestamp, err: null })) }) };
    if (failOnce.delete(params[0])) return { ok: false, status: 403 };
    return { ok: true, json: async () => ({ result: txs.get(params[0]) }) };
  };
  const rpc = new SolanaRpc({ url: "https://rpc.example", fetchImpl, sleep: async () => {}, retries: 0 });
  const leaderTxEvents = new Map([[leaderBuy.signature, extractTradeEvents(txOf(leaderBuy))]]);
  const w = await fetchMintWindow(rpc, MINT, { ...leaderBuy, seq: 0 }, leaderTxEvents, []);
  assert.equal(w.status, "OK");
  assert.equal(w.stream.length, events.length);
  assert.deepEqual(rpc.stats.error_codes, { 403: 2 });
  const msg = new SolanaRpc({ url: "https://rpc.example", sleep: async () => {}, retries: 0,
    fetchImpl: async () => ({ ok: true, json: async () => ({ error: { code: -32015, message: "Transaction version (0) is not supported https://x.example/?api-key=SECRET" } }) }) });
  await assert.rejects(msg.call("getTransaction", ["s"]));
  assert.match(msg.stats.error_samples["-32015"], /^getTransaction: Transaction version \(0\) is not supported \[url\]$/);
  const always = new SolanaRpc({ url: "https://rpc.example", sleep: async () => {}, retries: 0,
    fetchImpl: async (_u, init) => JSON.parse(init.body).method === "getSignaturesForAddress"
      ? { ok: true, json: async () => ({ result: [{ signature: "x1", blockTime: 1700000001, err: null }] }) }
      : { ok: false, status: 403 } });
  const bad = await fetchMintWindow(always, MINT, { signature: "lb", timestamp: 1700000000, seq: 0 }, new Map(), []);
  assert.equal(bad.status, "MINT_HISTORY_INCOMPLETE");
  assert.equal(bad.failed, 1);
});

test("transaction reads accept v1 transactions", async () => {
  let cfg;
  const rpc = new SolanaRpc({ url: "https://rpc.example", sleep: async () => {},
    fetchImpl: async (_u, init) => { cfg = JSON.parse(init.body).params[1]; return { ok: true, json: async () => ({ result: null }) }; } });
  await rpc.transaction("sig");
  assert.equal(cfg.maxSupportedTransactionVersion, 1);
});

test("RPC client paces requests under the provider rate limit", async () => {
  const waits = [];
  const rpc = new SolanaRpc({ url: "https://rpc.example", minIntervalMs: 110, now: () => 0,
    sleep: async ms => { waits.push(ms); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ result: 1 }) }) });
  await Promise.all([1, 2, 3, 4, 5].map(() => rpc.call("getSlot", [])));
  // With the clock frozen at 0, each call is scheduled 110 ms after the previous one.
  assert.deepEqual(waits.sort((a, b) => a - b), [110, 220, 330, 440]);
});

test("RPC client retries rate limits and never leaks the URL in errors", async () => {
  let n = 0;
  const rpc = new SolanaRpc({ url: "https://secret-key.example/?api-key=SECRET", sleep: async () => {},
    fetchImpl: async () => (++n < 3 ? { ok: false, status: 429 } : { ok: true, json: async () => ({ result: 42 }) }) });
  assert.equal(await rpc.call("getSlot", []), 42);
  assert.equal(rpc.stats.retries, 2);
  const bad = new SolanaRpc({ url: "https://secret-key.example/?api-key=SECRET", retries: 0, sleep: async () => {},
    fetchImpl: async () => ({ ok: false, status: 403 }) });
  await assert.rejects(bad.call("getSlot", []), e => !String(e.message).includes("SECRET"));
});

// ---------- CLI arguments ----------
test("CLI validates wallets, period, stake and RPC URL", () => {
  const env = { PULSE_SOLANA_RPC_URL: "https://rpc.example" };
  assert.deepEqual(parseArgs(["--wallets", LEADER, "--stake-usd", "50"], env).errors, []);
  const bad = parseArgs(["--wallets", "not-a-wallet", "--days", "9"], {});
  for (const e of ["WALLET_INVALID", "DAYS_MUST_BE_7_15_OR_30", "STAKE_REQUIRED", "PULSE_SOLANA_RPC_URL_REQUIRED"])
    assert.ok(bad.errors.includes(e), e);
  assert.ok(parseArgs(["--wallets", LEADER, "--stake-sol", "1"], { PULSE_SOLANA_RPC_URL: "http://x" }).errors
    .includes("PULSE_SOLANA_RPC_URL_INVALID"));
  const fromEnv = parseArgs([], { ...env, BACKTEST_WALLETS: `${LEADER}, ${OTHER}`, BACKTEST_STAKE_USD: "1000", BACKTEST_DAYS: "7" });
  assert.deepEqual(fromEnv.wallets, [LEADER, OTHER]);
  assert.equal(fromEnv.days, 7);
});

test("backtest code is read-only: no signing, keys or sending", () => {
  const files = [...readdirSync(new URL("./src/backtest/", import.meta.url)).map(f => "./src/backtest/" + f),
    "./scripts/backtest-wallet.mjs"];
  for (const f of files) {
    const code = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(code, /sendTransaction|sendRawTransaction|signTransaction|\.sign\s*\(|Keypair|secretKey|privateKey/i, f);
  }
});
