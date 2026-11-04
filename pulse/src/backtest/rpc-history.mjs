// Read-only history fetcher over standard Solana JSON-RPC (works with any
// provider URL, e.g. Helius). Only getSignaturesForAddress and getTransaction.
import { extractTradeEvents } from "./pump-trade-event.mjs";

export class SolanaRpc {
  // minIntervalMs 110 keeps us under 10 requests/second (Helius free plan).
  constructor({ url, fetchImpl = globalThis.fetch, maxConcurrent = 4, timeoutMs = 15000,
    retries = 5, minIntervalMs = 110, now = () => Date.now(),
    sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    if (!url) throw new Error("RPC_URL_REQUIRED");
    this.url = url; this.fetch = fetchImpl; this.maxConcurrent = maxConcurrent;
    this.timeoutMs = timeoutMs; this.retries = retries; this.sleep = sleep;
    this.active = 0; this.waiting = []; this.id = 0;
    this.minIntervalMs = minIntervalMs; this.now = now; this.nextStartMs = 0;
    this.stats = { calls: 0, retries: 0, errors: 0, error_codes: {}, error_samples: {} };
  }
  async #slot() {
    if (this.active < this.maxConcurrent) { this.active++; return; }
    await new Promise(r => this.waiting.push(r));
    this.active++;
  }
  #release() { this.active--; this.waiting.shift()?.(); }

  async call(method, params) {
    await this.#slot();
    try {
      for (let attempt = 0; ; attempt++) {
        const startAt = Math.max(this.now(), this.nextStartMs);
        this.nextStartMs = startAt + this.minIntervalMs;
        if (startAt > this.now()) await this.sleep(startAt - this.now());
        this.stats.calls++;
        let res, body;
        try {
          res = await this.fetch(this.url, { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
            signal: AbortSignal.timeout(this.timeoutMs) });
          body = res.ok ? await res.json() : null;
        } catch { res = null; }
        const code = res ? String(body?.error?.code ?? res.status) : "NETWORK";
        // -32004/-32014: block or status not available yet (transient on fresh slots).
        const retryable = !res || res.status === 429 || res.status >= 500 ||
          [429, -32005, -32004, -32014].includes(body?.error?.code);
        if (res?.ok && body && !body.error) return body.result;
        if (!retryable || attempt >= this.retries) {
          this.stats.errors++;
          this.stats.error_codes[code] = (this.stats.error_codes[code] ?? 0) + 1;
          // Keep the provider's first message per code (never the URL) to diagnose failures.
          if (!this.stats.error_samples[code] && body?.error?.message)
            this.stats.error_samples[code] = `${method}: ${String(body.error.message).replace(/https?:\/\/\S+/g, "[url]").slice(0, 220)}`;
          throw new Error(`RPC_${method}_${code}`);
        }
        this.stats.retries++;
        await this.sleep(Math.min(16000, 1000 * 2 ** attempt));
      }
    } finally { this.#release(); }
  }

  // Newest first, paging backwards. Stops at `sinceTs` or `max` entries.
  async signatures(address, { before, until, sinceTs = -Infinity, max = 1000 } = {}) {
    const out = [];
    let cursor = before, truncated = false;
    for (;;) {
      const page = await this.call("getSignaturesForAddress",
        [address, { limit: 1000, commitment: "confirmed", ...(cursor ? { before: cursor } : {}), ...(until ? { until } : {}) }]);
      if (!Array.isArray(page) || page.length === 0) break;
      for (const s of page) {
        if (s.blockTime != null && s.blockTime < sinceTs) return { list: out, truncated: false };
        if (out.length >= max) return { list: out, truncated: true };
        out.push(s);
      }
      if (page.length < 1000) break;
      cursor = page[page.length - 1].signature;
    }
    return { list: out, truncated };
  }

  transaction(signature) {
    return this.call("getTransaction", [signature,
      // Accept legacy, v0 and the newer v1 transactions: the first real run lost
      // 59 of 60 windows to "Transaction version (1) is not supported" (-32015).
      { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
  }
}

async function mapLimited(items, fn) {
  return Promise.all(items.map(fn)); // concurrency is enforced inside SolanaRpc
}

// Leader trades on the pump.fun curve inside the window, newest first.
// Stops reading transactions once `maxBuys` leader BUYs were found (plus the
// rest of that chunk), so very active wallets cost a bounded number of calls.
export async function fetchLeaderHistory(rpc, wallet, { sinceTs, maxTxs = 3000, maxBuys = Infinity,
  chunk = 40, deadlineMs = Infinity, now = () => Date.now() } = {}) {
  const { list, truncated } = await rpc.signatures(wallet, { sinceTs, max: maxTxs });
  const ok = list.filter(s => s.err == null);
  const txEvents = new Map();
  let failed = 0, read = 0, buys = 0, stoppedEarly = false, oldestReadTs = null;
  for (let i = 0; i < ok.length; i += chunk) {
    if (buys >= maxBuys || now() >= deadlineMs) { stoppedEarly = true; break; }
    const part = ok.slice(i, i + chunk);
    await mapLimited(part, async s => {
      try {
        const evs = extractTradeEvents(await rpc.transaction(s.signature));
        if (evs.length) txEvents.set(s.signature, evs);
        buys += evs.filter(e => e.user === wallet && e.isBuy).length;
      } catch { failed++; }
    });
    read += part.length;
    const ts = part.at(-1)?.blockTime;
    if (ts != null) oldestReadTs = ts;
  }
  const leaderEvents = [...txEvents.values()].flat().filter(e => e.user === wallet);
  return { leaderEvents, txEvents, leaderSignatures: ok,
    stats: { signatures: list.length, ok: ok.length, read, failed, with_curve_trades: txEvents.size,
      leader_curve_trades: leaderEvents.length, truncated, stopped_early: stoppedEarly,
      covered_since_ts: stoppedEarly || truncated ? oldestReadTs : sinceTs } };
}

// All curve trades of `mint` from the leader BUY up to ~maxHoldSec later.
export async function fetchMintWindow(rpc, mint, leaderBuy, leaderTxEvents, leaderSignatures,
  { maxHoldSec = 120, marginSec = 30, maxSignatures = 3000, maxTxs = 600, retryPasses = 2, retryPauseMs = 2000 } = {}) {
  const horizon = leaderBuy.timestamp + maxHoldSec + marginSec;
  // Bound the backwards search with a later leader transaction, so we never
  // page through a token's whole life up to today.
  const later = leaderSignatures.filter(s => s.blockTime != null && s.blockTime >= horizon)
    .sort((a, b) => a.blockTime - b.blockTime)[0];
  const sigs = await rpc.signatures(mint, { before: later?.signature, until: leaderBuy.signature, max: maxSignatures });
  if (sigs.truncated) return { status: "MINT_TOO_ACTIVE" };
  const chronological = sigs.list.slice().reverse()
    .filter(s => s.err == null && (s.blockTime == null || s.blockTime <= horizon));
  if (chronological.length > maxTxs) return { status: "MINT_TOO_ACTIVE" };
  const fetched = new Array(chronological.length);
  let failed = 0;
  const readOne = async (s, i) => {
    try { fetched[i] = extractTradeEvents(await rpc.transaction(s.signature)); return true; } catch { return false; }
  };
  let pending = chronological.map((s, i) => i);
  // First pass in parallel, then slower sequential passes for whatever failed,
  // so one rate-limit burst does not discard a whole window.
  for (let pass = 0; pass < 1 + retryPasses && pending.length; pass++) {
    if (pass > 0) await rpc.sleep(retryPauseMs * pass);
    const results = pass === 0
      ? await mapLimited(pending, i => readOne(chronological[i], i))
      : await pending.reduce(async (acc, i) => [...await acc, await readOne(chronological[i], i)], Promise.resolve([]));
    pending = pending.filter((_, k) => !results[k]);
  }
  failed = pending.length;
  if (failed > 0) return { status: "MINT_HISTORY_INCOMPLETE", failed };
  const leaderEvs = (leaderTxEvents.get(leaderBuy.signature) ?? []).filter(e => e.mint === mint)
    .map(e => ({ ...e, rank: -1 }));
  const rest = fetched.flatMap((evs, rank) => (evs ?? []).filter(e => e.mint === mint).map(e => ({ ...e, rank })));
  const stream = [...leaderEvs, ...rest].sort((a, b) => a.slot - b.slot || a.rank - b.rank || a.seq - b.seq);
  return { status: "OK", stream, txs: chronological.length };
}
