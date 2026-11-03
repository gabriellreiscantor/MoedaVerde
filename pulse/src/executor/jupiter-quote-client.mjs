// Quote-only Jupiter Swap V2 client for the DRY_RUN executor.
// makeV2QuoteUrl never adds a taker, so Jupiter returns prices and NO
// transaction; validateV2Price rejects any response that carries one.
import { makeV2QuoteUrl, validateV2Price, classifyV2HttpFailure }
  from "../../../supabase/functions/pulse-independent-quote/jupiter-v2-research.mjs";
import { WSOL } from "../../../supabase/functions/pulse-independent-quote/quote-guard.mjs";

export { WSOL };

export class JupiterQuoteClient {
  constructor({ apiKey, minIntervalMs = 1100, timeoutMs = 2500,
    fetchImpl = globalThis.fetch, now = () => Date.now(), sleep } = {}) {
    if (!apiKey) throw new Error("JUPITER_API_KEY_REQUIRED");
    this.apiKey = apiKey; this.minIntervalMs = minIntervalMs; this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl; this.now = now;
    this.sleep = sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
    this.queue = Promise.resolve(); this.lastStartMs = -Infinity;
    this.stats = { requests: 0, failures: {}, rate_wait_ms: 0 };
  }

  // Serializes requests so the provider's rate limit is respected.
  quote(inputMint, outputMint, amountRaw) {
    const run = this.queue.then(() => this.#request(inputMint, outputMint, String(amountRaw)));
    this.queue = run.catch(() => {});
    return run;
  }

  buyQuote(mint, lamports) { return this.quote(WSOL, mint, lamports); }
  sellQuote(mint, tokensRaw) { return this.quote(mint, WSOL, tokensRaw); }

  async #request(inputMint, outputMint, amount) {
    const wait = this.lastStartMs + this.minIntervalMs - this.now();
    if (wait > 0) { this.stats.rate_wait_ms += wait; await this.sleep(wait); }
    this.lastStartMs = this.now();
    const url = makeV2QuoteUrl(inputMint, outputMint, amount);
    if (!url) return this.#fail("V2_INVALID_QUOTE_INPUT", null, this.lastStartMs);
    this.stats.requests++;
    const startedAt = this.now();
    let res, body;
    try {
      res = await this.fetch(url, { headers: { "x-api-key": this.apiKey },
        signal: AbortSignal.timeout(this.timeoutMs) });
      body = res.ok ? await res.json() : null;
    } catch {
      return this.#fail("V2_NETWORK_OR_TIMEOUT", null, startedAt);
    }
    const finishedAt = this.now();
    if (!res.ok) return this.#fail(classifyV2HttpFailure(res.status), res.status, startedAt, finishedAt);
    const quote = validateV2Price(body, { inputMint, outputMint, amount });
    if (quote.status !== "V2_QUOTE_INDICATIVE") return this.#fail(quote.status, res.status, startedAt, finishedAt);
    return { ok: true, quote, startedAt, finishedAt, latencyMs: finishedAt - startedAt };
  }

  #fail(status, httpStatus, startedAt, finishedAt = this.now()) {
    this.stats.failures[status] = (this.stats.failures[status] ?? 0) + 1;
    return { ok: false, status, httpStatus, startedAt, finishedAt, latencyMs: finishedAt - startedAt };
  }
}
