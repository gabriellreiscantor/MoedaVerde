#!/usr/bin/env node
// Finds new wallets worth backtesting (read-only). See src/discovery/discover.mjs.
// Env: PULSE_SOLANA_RPC_URL, DISCOVERY_HOURS (24), DISCOVERY_MAX_MINTS (60),
// DISCOVERY_CANDIDATES (5), DISCOVERY_RANKING (app/data/ranking.json), DISCOVERY_OUT.
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { SolanaRpc } from "../src/backtest/rpc-history.mjs";
import { discoverWallets, discoveryReport } from "../src/discovery/discover.mjs";

const num = (v, d, lo, hi) => { const n = Number(v ?? d); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

// Wallets analysed in the last `days` are not re-tested (saves RPC credits).
export function recentlyAnalysed(ranking, nowMs, days = 7) {
  return new Set(Object.values(ranking?.wallets ?? {})
    .filter(w => nowMs - Date.parse(w.analyzed_at ?? 0) < days * 86400000).map(w => w.address));
}

async function main() {
  const env = process.env;
  const hours = num(env.DISCOVERY_HOURS, 24, 1, 72), maxMints = num(env.DISCOVERY_MAX_MINTS, 60, 5, 200);
  const maxCandidates = num(env.DISCOVERY_CANDIDATES, 5, 1, 10);
  const url = String(env.PULSE_SOLANA_RPC_URL ?? "").trim();
  if (!url || hours === null || maxMints === null || maxCandidates === null) {
    console.error(JSON.stringify({ status: "INVALID_ARGS" })); process.exit(2);
  }
  const out = env.DISCOVERY_OUT ?? "./discovery-out";
  await mkdir(out, { recursive: true });
  let ranking = null;
  try { ranking = JSON.parse(await readFile(env.DISCOVERY_RANKING ?? "app/data/ranking.json", "utf8")); } catch {}
  const rpc = new SolanaRpc({ url });
  const r = await discoverWallets(rpc, { nowTs: Math.floor(Date.now() / 1000), lookbackHours: hours, maxMints,
    maxCandidates, skip: recentlyAnalysed(ranking, Date.now()), deadlineMs: Date.now() + 40 * 60000,
    log: m => console.error("[discovery]", m) });
  const md = discoveryReport(r, { lookbackHours: hours });
  await writeFile(join(out, "discovery.json"), JSON.stringify({ ...r, rpc: rpc.stats }, null, 2));
  await writeFile(join(out, "discovery.md"), md);
  await writeFile(join(out, "candidates.txt"), r.candidates.join(","));
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, md + "\n\n");
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `wallets=${r.candidates.join(",")}\n`);
  console.log(md);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => {
  console.error(JSON.stringify({ status: "DISCOVERY_FAILED", error: String(e?.message ?? e).slice(0, 160) })); process.exit(1);
});
