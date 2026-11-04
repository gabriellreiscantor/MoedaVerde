#!/usr/bin/env node
// Backtest of copying one or more wallets on pump.fun, read-only.
// Usage: PULSE_SOLANA_RPC_URL=... node pulse/scripts/backtest-wallet.mjs \
//   --wallets A,B --days 30 --stake-usd 50 [--sol-usd 160] [--delays 0,500,1000,2000]
//   [--max-buys 150] [--out ./backtest-out]
import { mkdir, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { SolanaRpc, fetchLeaderHistory, fetchMintWindow } from "../src/backtest/rpc-history.mjs";
import { runMatrix, defaultParams } from "../src/backtest/copy-backtest.mjs";
import { walletReport, fullReport } from "../src/backtest/report.mjs";

const WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const log = (...a) => console.error("[backtest]", ...a);

export function parseArgs(argv, env = {}) {
  const get = (name, fallback) => {
    const i = argv.indexOf("--" + name);
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
  };
  const errors = [];
  const wallets = String(get("wallets", env.BACKTEST_WALLETS ?? "")).split(/[\s,]+/).filter(Boolean);
  if (!wallets.length) errors.push("WALLETS_REQUIRED");
  if (wallets.some(w => !WALLET_RE.test(w))) errors.push("WALLET_INVALID");
  if (wallets.length > 10) errors.push("TOO_MANY_WALLETS");
  const days = Number(get("days", env.BACKTEST_DAYS ?? 30));
  if (![7, 15, 30].includes(days)) errors.push("DAYS_MUST_BE_7_15_OR_30");
  const stakeUsd = get("stake-usd", env.BACKTEST_STAKE_USD) ? Number(get("stake-usd", env.BACKTEST_STAKE_USD)) : null;
  const stakeSol = get("stake-sol", env.BACKTEST_STAKE_SOL) ? Number(get("stake-sol", env.BACKTEST_STAKE_SOL)) : null;
  if (stakeUsd === null && stakeSol === null) errors.push("STAKE_REQUIRED");
  if (stakeUsd !== null && !(stakeUsd > 0 && stakeUsd <= 100000)) errors.push("STAKE_USD_INVALID");
  if (stakeSol !== null && !(stakeSol > 0 && stakeSol <= 1000)) errors.push("STAKE_SOL_INVALID");
  const solUsdRaw = get("sol-usd", env.BACKTEST_SOL_USD);
  const solUsd = solUsdRaw ? Number(solUsdRaw) : null;
  if (solUsd !== null && !(solUsd > 0)) errors.push("SOL_USD_INVALID");
  const delays = String(get("delays", env.BACKTEST_DELAYS ?? "0,500,1000,2000")).split(",").map(Number);
  if (!delays.length || delays.some(d => !Number.isInteger(d) || d < 0 || d > 10000)) errors.push("DELAYS_INVALID");
  const maxBuys = Number(get("max-buys", env.BACKTEST_MAX_BUYS ?? 40));
  const maxMinutes = Number(get("max-minutes", env.BACKTEST_MAX_MINUTES ?? 100));
  if (!(maxMinutes >= 1 && maxMinutes <= 340)) errors.push("MAX_MINUTES_INVALID");
  if (!Number.isInteger(maxBuys) || maxBuys < 1 || maxBuys > 2000) errors.push("MAX_BUYS_INVALID");
  const rpcUrl = String(env.PULSE_SOLANA_RPC_URL ?? "").trim();
  if (!rpcUrl) errors.push("PULSE_SOLANA_RPC_URL_REQUIRED");
  else { try { if (new URL(rpcUrl).protocol !== "https:") throw 0; } catch { errors.push("PULSE_SOLANA_RPC_URL_INVALID"); } }
  return { errors, wallets, days, stakeUsd, stakeSol, solUsd, delays: [...new Set(delays)].sort((a, b) => a - b),
    maxBuys, maxMinutes, rpcUrl, out: get("out", env.BACKTEST_OUT ?? "./backtest-out") };
}

async function currentSolUsd() {
  const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
    { signal: AbortSignal.timeout(10000) });
  const v = (await res.json())?.solana?.usd;
  if (!(Number(v) > 0)) throw new Error("SOL_PRICE_UNAVAILABLE");
  return Number(v);
}

export async function backtestOne(rpc, wallet, { days, maxBuys, stakeLamports, delays, nowTs, maxHoldSec,
  deadlineMs = Infinity }) {
  const sinceTs = nowTs - days * 86400;
  log(`${wallet}: lendo histórico de ${days} dias (até ${maxBuys} compras mais recentes)`);
  const hist = await fetchLeaderHistory(rpc, wallet, { sinceTs, maxBuys, deadlineMs });
  log(`${wallet}: ${hist.stats.read} transações lidas, ${hist.stats.leader_curve_trades} trades na curva (${rpc.stats.calls} chamadas RPC)`);
  const allBuys = hist.leaderEvents.filter(e => e.isBuy).sort((a, b) => a.slot - b.slot || a.seq - b.seq);
  const buys = allBuys.slice(-maxBuys);
  const streams = new Map(), missing = new Map(), byMint = new Map();
  let n = 0;
  let timedOut = false;
  for (const b of buys) {
    n++;
    if (Date.now() >= deadlineMs) { missing.set(b.signature, "TIME_BUDGET_EXCEEDED"); timedOut = true; continue; }
    const covered = (byMint.get(b.mint) ?? []).find(s => s.some(e => e.signature === b.signature && e.seq === b.seq));
    if (covered) { streams.set(b.signature, covered); continue; }
    try {
      const w = await fetchMintWindow(rpc, b.mint, b, hist.txEvents, hist.leaderSignatures, { maxHoldSec });
      if (w.status === "OK") {
        streams.set(b.signature, w.stream);
        byMint.set(b.mint, [...(byMint.get(b.mint) ?? []), w.stream]);
      } else missing.set(b.signature, w.status);
    } catch { missing.set(b.signature, "MINT_HISTORY_FETCH_FAILED"); }
    if (n % 10 === 0) log(`${wallet}: ${n}/${buys.length} compras processadas (${rpc.stats.calls} chamadas RPC)`);
  }
  const leaderEvents = hist.leaderEvents.filter(e => !e.isBuy || buys.includes(e));
  const matrix = runMatrix({ wallet, leaderEvents, streams, missing, nowTs, delaysMs: delays, stakeLamports,
    windowsDays: [7, 15, 30].filter(d => d <= days), base: { maxHoldSec } });
  return { matrix, fetchStats: { ...hist.stats, buys_total: allBuys.length, buys_backtested: buys.length,
    buys_capped: allBuys.length > buys.length, timed_out: timedOut,
    rpc_error_codes: { ...rpc.stats.error_codes }, rpc_error_samples: { ...rpc.stats.error_samples },
    rpc_calls: rpc.stats.calls } };
}

async function main() {
  const args = parseArgs(process.argv.slice(2), process.env);
  if (args.errors.length) { console.error(JSON.stringify({ status: "INVALID_ARGS", errors: args.errors })); process.exit(2); }
  let solUsd = args.solUsd;
  if (args.stakeUsd !== null && solUsd === null) {
    try { solUsd = await currentSolUsd(); }
    catch { console.error(JSON.stringify({ status: "SOL_PRICE_UNAVAILABLE", hint: "use --sol-usd" })); process.exit(2); }
  }
  const stakeSol = args.stakeSol ?? args.stakeUsd / solUsd;
  const stakeLamports = BigInt(Math.round(stakeSol * 1e9));
  const rpc = new SolanaRpc({ url: args.rpcUrl });
  const nowTs = Math.floor(Date.now() / 1000);
  const { maxHoldSec } = defaultParams();
  await mkdir(args.out, { recursive: true });
  const sections = [], results = [];
  const deadlineMs = Date.now() + args.maxMinutes * 60000;
  const usd = args.stakeUsd !== null ? solUsd : null;
  // Results are written after EVERY wallet, so a timeout never loses finished work.
  const flush = async () => {
    const md = fullReport(sections, { solUsd: usd });
    const json = JSON.stringify({ args: { ...args, rpcUrl: undefined }, solUsd, stakeSol, results, rpc: rpc.stats },
      (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
    await writeFile(join(args.out, "backtest.json"), json);
    await writeFile(join(args.out, "backtest.md"), md);
    return md;
  };
  for (const wallet of args.wallets) {
    let section;
    if (Date.now() >= deadlineMs) {
      results.push({ wallet, error: "TIME_BUDGET_EXCEEDED" });
      section = `## Carteira ${wallet}\n\nNão analisada: tempo esgotado. Rode de novo só com ela.`;
    } else try {
      const r = await backtestOne(rpc, wallet, { ...args, stakeLamports, nowTs, maxHoldSec, deadlineMs });
      results.push({ wallet, ...r });
      section = walletReport(r.matrix, { solUsd: usd, stakeUsd: args.stakeUsd, fetchStats: r.fetchStats });
    } catch (e) {
      results.push({ wallet, error: String(e?.message ?? e).slice(0, 120) });
      section = `## Carteira ${wallet}\n\nFalhou: ${String(e?.message ?? e).slice(0, 120)}`;
    }
    sections.push(section);
    await flush();
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, section + "\n\n");
    console.log(section + "\n");
  }
  const md = await flush();
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
    md.slice(md.indexOf("### Como ler")) + "\n");
  if (results.every(r => r.error)) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main();
