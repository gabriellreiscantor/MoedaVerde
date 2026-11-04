// Wallet discovery for the Pulse ranking, read-only over standard Solana RPC.
// Idea: tokens that graduated from the pump.fun curve are the real winners.
// Wallets that bought EARLY in several of them (not in the creation block,
// not the creator) are candidates to copy. Hyperactive wallets are bots and
// are dropped before the (expensive) backtest.
import { PUMP_PROGRAM_ID, base58Encode, extractTradeEvents, isSolQuoted } from "../backtest/pump-trade-event.mjs";

// Wallet that signs pump.fun migrations to PumpSwap (public, used by migration listeners).
export const PUMP_MIGRATION_ACCOUNT = "39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg";
// pump.fun Global account (holds withdraw_authority, which signs every migrate).
export const PUMP_GLOBAL = "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf";
const GLOBAL_DISCRIMINATOR = [167, 232, 232, 177, 200, 108, 114, 127];
// From the official IDL (@pump-fun/pump-sdk 4.3.1): migrate instruction.
export const MIGRATE_DISCRIMINATOR = [155, 234, 231, 146, 236, 158, 162, 30];
const MIGRATE_MINT_ACCOUNT_INDEX = 2; // global, withdraw_authority, mint, ...
// Global layout: disc(8) initialized(1) authority(32) fee_recipient(32) 6×u64(48) withdraw_authority.
const WITHDRAW_AUTHORITY_OFFSET = 8 + 1 + 32 + 32 + 48;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(str) {
  let n = 0n;
  for (const c of String(str)) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) throw new Error("BASE58_INVALID");
    n = n * 58n + BigInt(v);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of String(str)) { if (c === "1") bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}

export function parseWithdrawAuthority(accountInfo) {
  const v = accountInfo?.value;
  if (!v || v.owner !== PUMP_PROGRAM_ID) throw new Error("PUMP_GLOBAL_NOT_FOUND");
  const raw = Buffer.from(Array.isArray(v.data) ? v.data[0] : v.data, "base64");
  if (raw.length < WITHDRAW_AUTHORITY_OFFSET + 32 || GLOBAL_DISCRIMINATOR.some((b, i) => raw[i] !== b))
    throw new Error("PUMP_GLOBAL_LAYOUT_UNEXPECTED");
  return base58Encode(raw.subarray(WITHDRAW_AUTHORITY_OFFSET, WITHDRAW_AUTHORITY_OFFSET + 32));
}

function accountKeys(tx) {
  const keys = (tx?.transaction?.message?.accountKeys ?? []).map(k => (typeof k === "string" ? k : k?.pubkey));
  const loaded = tx?.meta?.loadedAddresses ?? {};
  return [...keys, ...(loaded.writable ?? []), ...(loaded.readonly ?? [])];
}

// Mint migrated by this transaction, or null. Looks at top-level and inner instructions.
export function findMigratedMint(tx) {
  if (!tx || tx.meta?.err) return null;
  const keys = accountKeys(tx);
  const top = tx.transaction?.message?.instructions ?? [];
  const inner = (tx.meta?.innerInstructions ?? []).flatMap(g => g.instructions ?? []);
  for (const ix of [...top, ...inner]) {
    if (keys[ix.programIdIndex] !== PUMP_PROGRAM_ID || !Array.isArray(ix.accounts)) continue;
    let data;
    try { data = base58Decode(ix.data); } catch { continue; }
    if (data.length < 8 || MIGRATE_DISCRIMINATOR.some((b, i) => data[i] !== b)) continue;
    const mint = keys[ix.accounts[MIGRATE_MINT_ACCOUNT_INDEX]];
    if (mint) return mint;
  }
  return null;
}

// Early buyers of one token, from its first transactions in chronological order.
// Skips the creation slot (dev buy and same-block bundles/snipers) and the creator.
export function earlyBuyers(chronoTxs, mint, { maxBuys = 40 } = {}) {
  const events = chronoTxs.flatMap(tx => extractTradeEvents(tx)).filter(e => e.mint === mint && isSolQuoted(e));
  if (!events.length) return { createdSlot: null, createdTs: null, buyers: [] };
  const createdSlot = chronoTxs.find(t => t?.slot != null)?.slot ?? events[0].slot;
  const createdTs = chronoTxs.find(t => t?.blockTime != null)?.blockTime ?? events[0].timestamp;
  const creator = events[0].slot === createdSlot && events[0].isBuy ? events[0].user : null;
  const seen = new Set(), buyers = [];
  for (const e of events) {
    if (!e.isBuy || e.slot === createdSlot || e.user === creator || seen.has(e.user)) continue;
    seen.add(e.user);
    buyers.push({ wallet: e.user, position: buyers.length + 1, solLamports: e.solAmount,
      secondsAfterCreate: createdTs != null && e.timestamp ? Math.max(0, e.timestamp - createdTs) : null });
    if (buyers.length >= maxBuys) break;
  }
  return { createdSlot, createdTs, creator, buyers };
}

// Wallets early in at least `minHits` distinct winners, best first.
export function rankCandidates(perMint, { minHits = 2, minSol = 0.05 } = {}) {
  const by = new Map();
  for (const { mint, buyers } of perMint) {
    for (const b of buyers) {
      if (Number(b.solLamports) / 1e9 < minSol) continue; // dust buys are usually bots probing
      const w = by.get(b.wallet) ?? { wallet: b.wallet, mints: new Set(), positions: [], seconds: [], sol: 0 };
      if (w.mints.has(mint)) continue;
      w.mints.add(mint); w.positions.push(b.position); w.sol += Number(b.solLamports) / 1e9;
      if (b.secondsAfterCreate != null) w.seconds.push(b.secondsAfterCreate);
      by.set(b.wallet, w);
    }
  }
  const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  return [...by.values()].filter(w => w.mints.size >= minHits)
    .map(w => ({ wallet: w.wallet, hits: w.mints.size, mints: [...w.mints],
      avgPosition: Math.round(avg(w.positions) * 10) / 10,
      avgSecondsAfterCreate: w.seconds.length ? Math.round(avg(w.seconds)) : null,
      avgSol: Math.round((w.sol / w.mints.size) * 1000) / 1000 }))
    .sort((a, b) => b.hits - a.hits || a.avgPosition - b.avgPosition);
}

// Activity check from one getSignaturesForAddress page (newest first).
export function classifyActivity(sigs, nowTs, { maxTxPerHour = 60, staleDays = 3 } = {}) {
  const list = (sigs ?? []).filter(s => s.blockTime != null);
  if (!list.length) return { status: "INACTIVE", txPerHour: 0 };
  const newest = list[0].blockTime, oldest = list.at(-1).blockTime;
  if (nowTs - newest > staleDays * 86400) return { status: "STALE", txPerHour: 0, lastTs: newest };
  const hours = Math.max((newest - oldest) / 3600, 1 / 60);
  const txPerHour = Math.round((list.length / hours) * 10) / 10;
  if (list.length >= 100 && txPerHour > maxTxPerHour) return { status: "BOT_LIKE", txPerHour, lastTs: newest };
  return { status: "OK", txPerHour, lastTs: newest };
}

// Full read-only pipeline. `rpc` is a SolanaRpc.
export async function discoverWallets(rpc, { nowTs, lookbackHours = 24, maxMints = 60, maxMintSignatures = 30000,
  firstTxs = 80, earlyBuys = 40, minHits = 2, maxSourceSignatures = 8000, checkTop = 15, maxCandidates = 5, skip = new Set(),
  log = () => {}, deadlineMs = Infinity } = {}) {
  let withdrawAuthority = null;
  try {
    withdrawAuthority = parseWithdrawAuthority(await rpc.call("getAccountInfo",
      [PUMP_GLOBAL, { encoding: "base64", commitment: "confirmed" }]));
  } catch (e) { log(`Global do pump.fun não lido (${e.message}); usando só a conta de migração`); }
  // Migrate transactions are found through the accounts that every migrate touches.
  const sources = [...new Set([PUMP_MIGRATION_ACCOUNT, withdrawAuthority].filter(Boolean))];
  const seenSig = new Set(), list = [];
  for (const addr of sources) {
    // Most transactions of these accounts are not migrations: read enough
    // signatures to cover the whole window (1 RPC call per 1000).
    const r = await rpc.signatures(addr, { sinceTs: nowTs - lookbackHours * 3600, max: maxSourceSignatures });
    log(`${addr}: ${r.list.length} transações no período${r.truncated ? " (limite atingido)" : ""}`);
    for (const s of r.list) if (!seenSig.has(s.signature)) { seenSig.add(s.signature); list.push(s); }
  }
  const mints = [];
  for (const s of list.filter(x => x.err == null)) {
    if (mints.length >= maxMints || Date.now() >= deadlineMs) break;
    try {
      const mint = findMigratedMint(await rpc.transaction(s.signature));
      if (mint && !mints.includes(mint)) mints.push(mint);
    } catch { /* skip unreadable */ }
  }
  log(`${mints.length} moedas graduadas nas últimas ${lookbackHours} h (${rpc.stats.calls} chamadas RPC)`);
  const perMint = [], skipped = {};
  const bump = k => { skipped[k] = (skipped[k] ?? 0) + 1; };
  for (const mint of mints) {
    if (Date.now() >= deadlineMs) { bump("TIME_BUDGET_EXCEEDED"); continue; }
    try {
      const sigs = await rpc.signatures(mint, { max: maxMintSignatures });
      if (sigs.truncated) { bump("MINT_TOO_ACTIVE"); continue; }
      const first = sigs.list.slice().reverse().filter(s => s.err == null).slice(0, firstTxs);
      const txs = await Promise.all(first.map(s => rpc.transaction(s.signature).catch(() => null)));
      if (txs.some(t => t === null)) { bump("MINT_HISTORY_INCOMPLETE"); continue; }
      const r = earlyBuyers(txs, mint, { maxBuys: earlyBuys });
      if (!r.buyers.length) { bump("NO_CURVE_BUYS"); continue; }
      perMint.push({ mint, ...r });
    } catch { bump("MINT_FETCH_FAILED"); }
  }
  log(`${perMint.length} moedas com compradores iniciais lidos (${rpc.stats.calls} chamadas RPC)`);
  const ranked = rankCandidates(perMint, { minHits });
  const checked = [], candidates = [];
  for (const c of ranked.filter(x => !skip.has(x.wallet)).slice(0, checkTop)) {
    let activity;
    try { activity = classifyActivity(await rpc.call("getSignaturesForAddress", [c.wallet, { limit: 1000 }]), nowTs); }
    catch { activity = { status: "UNREADABLE" }; }
    checked.push({ ...c, activity });
    if (activity.status === "OK" && candidates.length < maxCandidates) candidates.push(c.wallet);
  }
  return { withdrawAuthority, mints: mints.length, mintsRead: perMint.length, skipped,
    ranked: ranked.length, checked, candidates, rpcCalls: rpc.stats.calls };
}

const STATUS_PT = { OK: "ativa, ritmo humano", BOT_LIKE: "robô (opera demais)", STALE: "parada há dias",
  INACTIVE: "sem atividade", UNREADABLE: "não consegui ler" };

export function discoveryReport(r, { lookbackHours }) {
  const lines = [`## Descoberta de carteiras`, "",
    `Moedas que graduaram nas últimas ${lookbackHours} h: ${r.mints}. Lidas: ${r.mintsRead}.` +
    (Object.keys(r.skipped).length ? ` Puladas: ${Object.entries(r.skipped).map(([k, v]) => `${k}: ${v}`).join(", ")}.` : ""),
    `Carteiras que compraram cedo em 2 ou mais delas: ${r.ranked}.`, ""];
  if (r.checked.length) {
    lines.push("| Carteira | Moedas acertadas | Posição média | Segundos após a criação | SOL por compra | Situação |",
      "| --- | ---: | ---: | ---: | ---: | --- |");
    for (const c of r.checked)
      lines.push(`| ${c.wallet} | ${c.hits} | ${c.avgPosition} | ${c.avgSecondsAfterCreate ?? "—"} | ${c.avgSol} | ${STATUS_PT[c.activity.status] ?? c.activity.status}${c.activity.txPerHour ? ` · ${c.activity.txPerHour} tx/h` : ""} |`);
    lines.push("");
  }
  lines.push(r.candidates.length ? `Vão para o backtest: ${r.candidates.join(", ")}.` : "Nenhuma carteira nova passou nos filtros hoje.",
    "", `Chamadas RPC usadas: ${r.rpcCalls}.`);
  return lines.join("\n");
}
