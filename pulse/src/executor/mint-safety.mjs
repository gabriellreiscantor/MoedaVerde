// Read-only mint safety check (Dawn-style "trap" detection), fail-closed.
// A clean result means nothing dangerous was DETECTED on the mint account; it
// does not prove the token is safe (pool, creator and liquidity risks remain).
export const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

// Token-2022 extensions that do not change who can move, freeze or tax tokens.
const HARMLESS_EXTENSIONS = new Set([
  "metadataPointer", "tokenMetadata", "groupPointer", "groupMemberPointer",
  "tokenGroup", "tokenGroupMember"
]);

const fail = (reason, extra = {}) => ({ status: "UNSAFE", reason, ...extra });

// Pure: assess a getAccountInfo(jsonParsed) `value` for a mint account.
export function assessMintAccount(value) {
  if (!value || typeof value !== "object") return fail("MINT_ACCOUNT_NOT_FOUND");
  const program = value.owner;
  if (program !== SPL_TOKEN_PROGRAM && program !== TOKEN_2022_PROGRAM)
    return fail("MINT_OWNER_NOT_TOKEN_PROGRAM");
  const parsed = value.data?.parsed;
  if (parsed?.type !== "mint" || !parsed.info || typeof parsed.info !== "object")
    return fail("MINT_ACCOUNT_UNPARSED");
  const info = parsed.info;
  if (info.isInitialized !== true) return fail("MINT_NOT_INITIALIZED");
  const decimals = Number(info.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18)
    return fail("MINT_DECIMALS_INVALID");
  // A live freeze authority can freeze our token account after we buy.
  if (info.freezeAuthority != null) return fail("FREEZE_AUTHORITY_PRESENT", { decimals });
  // A live mint authority can dilute holders at will.
  if (info.mintAuthority != null) return fail("MINT_AUTHORITY_PRESENT", { decimals });

  const token2022 = program === TOKEN_2022_PROGRAM;
  const extensions = Array.isArray(info.extensions) ? info.extensions : [];
  if (!token2022 && extensions.length) return fail("UNEXPECTED_EXTENSIONS", { decimals });
  for (const ext of extensions) {
    const name = ext?.extension;
    if (HARMLESS_EXTENSIONS.has(name)) continue;
    if (name === "transferFeeConfig") {
      const s = ext.state ?? {};
      const bps = [s.newerTransferFee?.transferFeeBasisPoints, s.olderTransferFee?.transferFeeBasisPoints]
        .map(Number);
      if (bps.some(x => !Number.isFinite(x) || x > 0)) return fail("TRANSFER_FEE_ACTIVE", { decimals });
      if (s.transferFeeConfigAuthority != null) return fail("TRANSFER_FEE_CAN_BE_RAISED", { decimals });
      continue;
    }
    if (name === "transferHook") {
      if (ext.state?.programId != null || ext.state?.authority != null)
        return fail("TRANSFER_HOOK_PRESENT", { decimals });
      continue;
    }
    if (name === "permanentDelegate") return fail("PERMANENT_DELEGATE_PRESENT", { decimals });
    if (name === "nonTransferable") return fail("NON_TRANSFERABLE", { decimals });
    if (name === "defaultAccountState") return fail("DEFAULT_ACCOUNT_STATE_SET", { decimals });
    if (name === "pausableConfig") return fail("PAUSABLE", { decimals });
    return fail("UNKNOWN_TOKEN_EXTENSION", { decimals, extension: String(name).slice(0, 40) });
  }
  return { status: "NO_RISK_DETECTED", reason: null, decimals, token2022 };
}

// Network wrapper with a small cache. Errors are UNVERIFIED, never safe.
export class MintSafetyChecker {
  constructor({ rpcUrl, timeoutMs = 2500, fetchImpl = globalThis.fetch, now = () => Date.now(),
    cacheTtlMs = 600000, maxCache = 2000 } = {}) {
    this.rpcUrl = rpcUrl; this.timeoutMs = timeoutMs; this.fetch = fetchImpl; this.now = now;
    this.cacheTtlMs = cacheTtlMs; this.maxCache = maxCache; this.cache = new Map();
    this.stats = { requests: 0, errors: 0, cache_hits: 0 };
  }
  async check(mint) {
    const hit = this.cache.get(mint);
    if (hit && this.now() - hit.at < this.cacheTtlMs) { this.stats.cache_hits++; return hit.result; }
    this.stats.requests++;
    let result;
    try {
      const res = await this.fetch(this.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo",
          params: [mint, { encoding: "jsonParsed", commitment: "confirmed" }] }),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (!res.ok) throw new Error("RPC_HTTP_" + res.status);
      const body = await res.json();
      if (body?.error) throw new Error("RPC_ERROR");
      result = assessMintAccount(body?.result?.value);
    } catch {
      this.stats.errors++;
      return { status: "UNVERIFIED", reason: "MINT_SAFETY_RPC_FAILED" };
    }
    if (this.cache.size >= this.maxCache) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(mint, { at: this.now(), result });
    return result;
  }
}
