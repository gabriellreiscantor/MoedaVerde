// Bounded, observation-only dedupe for PumpDev trade messages.
// A transaction signature is NOT an event ID: one transaction may emit several trades.
export const MAX_TRADE_EVENT_IDENTITIES = 12000;

const eventPositions = [
  "eventIndex", "event_index", "txEventIndex", "logIndex", "log_index",
  "instructionIndex", "instruction_index", "innerInstructionIndex",
  "inner_instruction_index", "slotIndexId", "tradeIndex"
];

function canonical(value, depth = 0) {
  if (depth > 20) throw new RangeError("payload nesting limit");
  if (Array.isArray(value)) return `[${value.map(x => canonical(x, depth + 1)).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k], depth + 1)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function createTradeEventDeduper({maxEvents = MAX_TRADE_EVENT_IDENTITIES} = {}) {
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) throw new RangeError("invalid maxEvents");
  const seen = new Map();
  return {
    check(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "UNVERIFIABLE";
      const signature = String(raw.signature ?? raw.txSignature ?? raw.transactionSignature ?? raw.tx ?? "").trim();
      if (!signature || signature.length > 256) return "UNVERIFIABLE";
      let payload;
      try { payload = canonical(raw); } catch { return "UNVERIFIABLE"; }
      if (payload.length > 16000) return "UNVERIFIABLE";
      const position = eventPositions.filter(k => raw[k] !== undefined && raw[k] !== null)
        .map(k => [k, String(raw[k])]);
      const identity = position.length
        ? canonical(["indexed", signature, raw.mint, raw.traderPublicKey, raw.txType, position])
        : canonical(["unindexed", signature, payload]);
      if (seen.has(identity)) return seen.get(identity) === payload ? "DUPLICATE" : "CONFLICT";
      if (seen.size >= maxEvents) return "CAPACITY_EXCEEDED";
      seen.set(identity, payload);
      return "NEW";
    },
    size() { return seen.size; }
  };
}
