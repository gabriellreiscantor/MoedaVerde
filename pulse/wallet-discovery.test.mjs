import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { base58Decode, findMigratedMint, earlyBuyers, rankCandidates, classifyActivity, parseWithdrawAuthority,
  MIGRATE_DISCRIMINATOR, PUMP_GLOBAL, PUMP_MIGRATION_ACCOUNT, discoverWallets } from "./src/discovery/discover.mjs";
import { base58Encode, PUMP_PROGRAM_ID, TRADE_EVENT_DISCRIMINATOR } from "./src/backtest/pump-trade-event.mjs";
import { mergeRanking } from "./scripts/update-ranking.mjs";
import { recentlyAnalysed } from "./scripts/discover-wallets.mjs";
import { rankingModel } from "../app/pulse-model.mjs";

const key = n => base58Encode(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? n : 7)));
const MINT = key(1), CREATOR = key(2), SNIPER = key(3), A = key(4), B = key(5), C = key(6), AUTH = key(9);

function tradeLog({ mint = MINT, sol = 100_000_000n, isBuy = true, user, ts = 1000 }) {
  const b = Buffer.alloc(8 + 32 + 8 + 8 + 1 + 32 + 8 + 32);
  Buffer.from(TRADE_EVENT_DISCRIMINATOR).copy(b, 0);
  Buffer.from(base58Decode(mint)).copy(b, 8);
  b.writeBigUInt64LE(sol, 40); b.writeBigUInt64LE(1000n, 48); b[56] = isBuy ? 1 : 0;
  Buffer.from(base58Decode(user)).copy(b, 57); b.writeBigInt64LE(BigInt(ts), 89);
  for (let i = 0; i < 4; i++) b.writeBigUInt64LE(1_000_000n, 97 + i * 8);
  return "Program data: " + b.toString("base64");
}
const tx = (slot, ts, trades) => ({ slot, blockTime: ts, meta: { err: null, logMessages: trades.map(t => tradeLog({ ts, ...t })) },
  transaction: { signatures: ["s" + slot + trades.map(t => t.user[0]).join("")], message: { accountKeys: [] } } });

test("base58 decode inverts encode, including leading zeros", () => {
  const bytes = Uint8Array.from([0, 0, 5, 200, 1, 255]);
  assert.deepEqual([...base58Decode(base58Encode(bytes))], [...bytes]);
  assert.equal(base58Encode(base58Decode(PUMP_PROGRAM_ID)), PUMP_PROGRAM_ID);
});

test("finds the mint in a pump.fun migrate instruction (v0 loaded addresses too)", () => {
  const data = base58Encode(Uint8Array.from([...MIGRATE_DISCRIMINATOR, 1, 2]));
  const t = { meta: { err: null, loadedAddresses: { writable: [MINT], readonly: [] }, innerInstructions: [] },
    transaction: { message: { accountKeys: [AUTH, "G", PUMP_PROGRAM_ID],
      instructions: [{ programIdIndex: 2, accounts: [1, 0, 3], data }] } } };
  assert.equal(findMigratedMint(t), MINT);
  const other = structuredClone(t);
  other.transaction.message.instructions[0].data = base58Encode(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
  assert.equal(findMigratedMint(other), null);
});

test("reads withdraw_authority from the Global account and rejects other accounts", () => {
  const raw = Buffer.alloc(200);
  Buffer.from([167, 232, 232, 177, 200, 108, 114, 127]).copy(raw, 0);
  Buffer.from(base58Decode(AUTH)).copy(raw, 121);
  assert.equal(parseWithdrawAuthority({ value: { owner: PUMP_PROGRAM_ID, data: [raw.toString("base64"), "base64"] } }), AUTH);
  assert.throws(() => parseWithdrawAuthority({ value: { owner: "x", data: [raw.toString("base64")] } }), /NOT_FOUND/);
  raw[0] = 0;
  assert.throws(() => parseWithdrawAuthority({ value: { owner: PUMP_PROGRAM_ID, data: [raw.toString("base64")] } }), /LAYOUT/);
});

test("early buyers skip the creator and the creation block, keep order and timing", () => {
  const txs = [tx(10, 1000, [{ user: CREATOR }, { user: SNIPER }]), tx(11, 1001, [{ user: A }]),
    tx(12, 1003, [{ user: A }, { user: B, isBuy: false }]), tx(13, 1010, [{ user: B }])];
  const r = earlyBuyers(txs, MINT);
  assert.equal(r.creator, CREATOR);
  assert.deepEqual(r.buyers.map(b => [b.wallet, b.position, b.secondsAfterCreate]), [[A, 1, 1], [B, 2, 10]]);
});

test("candidates need hits in several winners, ignore dust and sort by hits", () => {
  const big = 200_000_000n, dust = 1_000_000n;
  const perMint = [
    { mint: "m1", buyers: [{ wallet: A, position: 1, solLamports: big }, { wallet: B, position: 3, solLamports: big }, { wallet: C, position: 2, solLamports: dust }] },
    { mint: "m2", buyers: [{ wallet: A, position: 2, solLamports: big }, { wallet: C, position: 1, solLamports: dust }] },
    { mint: "m3", buyers: [{ wallet: A, position: 4, solLamports: big }, { wallet: B, position: 1, solLamports: big }] }];
  const r = rankCandidates(perMint);
  assert.deepEqual(r.map(x => [x.wallet, x.hits]), [[A, 3], [B, 2]]);
  assert.equal(r[0].avgSol, 0.2);
});

test("activity filter drops bots and stale wallets", () => {
  const now = 1_000_000;
  const bot = Array.from({ length: 1000 }, (_, i) => ({ blockTime: now - i * 2 }));
  const human = Array.from({ length: 300 }, (_, i) => ({ blockTime: now - i * 600 }));
  assert.equal(classifyActivity(bot, now).status, "BOT_LIKE");
  assert.equal(classifyActivity(human, now).status, "OK");
  assert.equal(classifyActivity([{ blockTime: now - 5 * 86400 }], now).status, "STALE");
  assert.equal(classifyActivity([], now).status, "INACTIVE");
});

test("pipeline end to end over a fake RPC picks the human early buyer", async () => {
  const now = 2_000_000;
  const raw = Buffer.alloc(200); Buffer.from([167, 232, 232, 177, 200, 108, 114, 127]).copy(raw, 0);
  Buffer.from(base58Decode(AUTH)).copy(raw, 121);
  const M2 = key(7);
  const mig = mint => ({ meta: { err: null, innerInstructions: [] }, transaction: { message: { accountKeys: [AUTH, mint, PUMP_PROGRAM_ID],
    instructions: [{ programIdIndex: 2, accounts: [0, 0, 1], data: base58Encode(Uint8Array.from(MIGRATE_DISCRIMINATOR)) }] } } });
  const history = { [MINT]: [tx(10, now - 900, [{ user: CREATOR }]), tx(11, now - 899, [{ user: A }])],
    [M2]: [tx(20, now - 800, [{ mint: M2, user: CREATOR }]), tx(21, now - 790, [{ mint: M2, user: A }])] };
  const txBySig = new Map([["mig1", mig(MINT)], ["mig2", mig(M2)],
    ...Object.values(history).flat().map(t => [t.transaction.signatures[0], t])]);
  const rpc = { stats: { calls: 0 },
    async call(method, params) {
      if (method === "getAccountInfo") { assert.equal(params[0], PUMP_GLOBAL); return { value: { owner: PUMP_PROGRAM_ID, data: [raw.toString("base64")] } }; }
      if (method === "getSignaturesForAddress") return Array.from({ length: 50 }, (_, i) => ({ blockTime: now - i * 1200 }));
      throw new Error(method);
    },
    async signatures(addr) {
      if (addr === AUTH || addr === PUMP_MIGRATION_ACCOUNT) return { list: [{ signature: "mig1", err: null }, { signature: "mig2", err: null }], truncated: false };
      return { list: history[addr].map(t => ({ signature: t.transaction.signatures[0], err: null })).reverse(), truncated: false };
    },
    async transaction(sig) { return txBySig.get(sig); } };
  const r = await discoverWallets(rpc, { nowTs: now, minHits: 2 });
  assert.equal(r.mints, 2);
  assert.deepEqual(r.candidates, [A]);
  assert.equal(r.checked[0].activity.status, "OK");
});

test("ranking keeps why a wallet was discovered and the app shows it", () => {
  const backtest = { solUsd: 100, args: { stakeUsd: 50 }, results: [{ wallet: A, matrix: { stake_sol: 0.5,
    rows: [{ strategy: "PULSE_RULES", delay_ms: 1000, window_days: 30, priced: 9, net_sol: 0.4 },
      { strategy: "PULSE_RULES", delay_ms: 1000, window_days: 7, priced: 9, net_sol: 0.4 }] }, fetchStats: {} }] };
  const discovery = { checked: [{ wallet: A, hits: 3, avgPosition: 2, avgSecondsAfterCreate: 4, avgSol: 0.2, activity: { txPerHour: 3 } }] };
  const { ranking } = mergeRanking(null, backtest, "2026-11-04T10:00:00Z", discovery);
  assert.equal(ranking.wallets[A].discovery.hits, 3);
  const again = mergeRanking(ranking, backtest, "2026-11-05T10:00:00Z").ranking;
  assert.equal(again.wallets[A].discovery.hits, 3, "later backtests keep the discovery note");
  assert.match(rankingModel(again, "week")[0].tag, /comprou cedo em 3 moedas que graduaram/);
});

test("wallets analysed this week are not re-tested", () => {
  const s = recentlyAnalysed({ wallets: { a: { address: "a", analyzed_at: "2026-11-03T00:00:00Z" },
    b: { address: "b", analyzed_at: "2026-10-01T00:00:00Z" } } }, Date.parse("2026-11-04T00:00:00Z"));
  assert.deepEqual([...s], ["a"]);
});

test("discovery workflow is read-only apart from the ranking file and uses the RPC secret", () => {
  const wf = readFileSync(new URL("../.github/workflows/pulse-wallet-discovery.yml", import.meta.url), "utf8");
  assert.match(wf, /secrets\.PULSE_SOLANA_RPC_URL/);
  assert.match(wf, /git add app\/data\/ranking\.json\n/);
  assert.doesNotMatch(wf, /PRIVATE_KEY|SEED|JUPITER/i);
});
