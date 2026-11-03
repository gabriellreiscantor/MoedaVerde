// Decoder for pump.fun bonding-curve TradeEvent, as emitted in
// "Program data:" log lines. Layout and discriminator come from the official
// IDL in @pump-fun/pump-sdk 4.3.1 (src/idl/pump.json). Older events are
// shorter: the fields up to real_token_reserves are required, later ones are
// read only when present.
export const PUMP_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const TRADE_EVENT_DISCRIMINATOR = Uint8Array.from([189, 219, 127, 211, 78, 230, 97, 238]);
export const DEFAULT_TOTAL_FEE_BPS = 125n; // used only when an old event carries no fee fields

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
  return out;
}

class Reader {
  constructor(buf) { this.buf = buf; this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); this.o = 0; }
  left() { return this.buf.length - this.o; }
  need(n) { if (this.left() < n) throw new RangeError("SHORT"); }
  pubkey() { this.need(32); const k = base58Encode(this.buf.subarray(this.o, this.o + 32)); this.o += 32; return k; }
  u64() { this.need(8); const v = this.view.getBigUint64(this.o, true); this.o += 8; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.o, true); this.o += 8; return v; }
  u16() { this.need(2); const v = this.view.getUint16(this.o, true); this.o += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.o, true); this.o += 4; return v; }
  bool() { this.need(1); return this.buf[this.o++] !== 0; }
  string() { const n = this.u32(); this.need(n); this.o += n; }
}

// `data` = full event bytes, discriminator included. Returns null if not a TradeEvent.
export function decodeTradeEvent(data) {
  if (!(data instanceof Uint8Array) || data.length < 8) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== TRADE_EVENT_DISCRIMINATOR[i]) return null;
  const r = new Reader(data.subarray(8));
  let ev;
  try {
    ev = {
      mint: r.pubkey(), solAmount: r.u64(), tokenAmount: r.u64(), isBuy: r.bool(),
      user: r.pubkey(), timestamp: Number(r.i64()),
      virtualSolReserves: r.u64(), virtualTokenReserves: r.u64(),
      realSolReserves: r.u64(), realTokenReserves: r.u64()
    };
  } catch { return null; }
  ev.feeBps = null; ev.creatorFeeBps = null; ev.quoteMint = null; ev.layout = "BASE";
  try {
    r.pubkey(); ev.feeBps = r.u64(); r.u64();
    r.pubkey(); ev.creatorFeeBps = r.u64(); r.u64();
    ev.layout = "FEES";
    r.bool(); r.u64(); r.u64(); r.u64(); r.i64(); r.string(); r.bool();
    r.u64(); r.u64(); r.u64(); r.u64();
    const holders = r.u32(); r.need(holders * 34); r.o += holders * 34;
    ev.quoteMint = r.pubkey();
    ev.layout = "QUOTE";
  } catch { /* shorter historical layout: keep what was read */ }
  return ev;
}

export function totalFeeBps(ev) {
  if (ev.feeBps === null) return DEFAULT_TOTAL_FEE_BPS;
  return ev.feeBps + (ev.creatorFeeBps ?? 0n);
}

// SOL-quoted unless the event explicitly names another quote mint.
export function isSolQuoted(ev) {
  return ev.quoteMint === null || ev.quoteMint === WSOL_MINT || ev.quoteMint === "11111111111111111111111111111111";
}

// Extract TradeEvents from a getTransaction result (json or jsonParsed).
export function extractTradeEvents(tx) {
  if (!tx || tx.meta?.err) return [];
  const logs = Array.isArray(tx.meta?.logMessages) ? tx.meta.logMessages : [];
  const signature = tx.transaction?.signatures?.[0] ?? null;
  const out = [];
  for (const line of logs) {
    if (typeof line !== "string" || !line.startsWith("Program data: ")) continue;
    let bytes;
    try { bytes = Uint8Array.from(Buffer.from(line.slice(14), "base64")); } catch { continue; }
    const ev = decodeTradeEvent(bytes);
    if (ev) out.push({ ...ev, signature, slot: tx.slot ?? null, blockTime: tx.blockTime ?? null, seq: out.length });
  }
  return out;
}
