// Discovery probes are temporary OBSERVE_ONLY wallet samples, never registry promotions.
// Keep this selection in the cold setup path, outside the event decision hot path.
export const DISCOVERY_PROBE_MAX = 1;
export const DISCOVERY_PROBE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function selectDiscoveryProbeCandidates(candidates, registryRows, nowMs = Date.now()) {
  if (!Array.isArray(candidates) || !Array.isArray(registryRows) ||
      !Number.isFinite(nowMs)) throw new TypeError("Invalid discovery probe input");
  // Every registered address is excluded, including disabled and BLOCKED wallets.
  const known = new Set(registryRows.map(r => String(r?.address || "")).filter(Boolean));
  const dedupe = new Set();
  const eligible = [];
  for (const c of candidates) {
    const address = String(c?.address || "");
    if (!BASE58.test(address) || known.has(address) || dedupe.has(address)) continue;
    if (!["REPEAT_CANDIDATE","READY_FOR_REGISTRY_C"].includes(String(c.qualification))) continue;
    if (!(Number(c.scan_count) >= 3 && Number(c.distinct_mints) >= 2 &&
          Number(c.buy_sol_total) > 0)) continue;
    const seen = Date.parse(String(c.last_seen_at || ""));
    if (!Number.isFinite(seen) || seen > nowMs ||
        nowMs - seen > DISCOVERY_PROBE_MAX_AGE_MS) continue;
    dedupe.add(address);
    eligible.push({
      address,
      alias: "discovery · " + address.slice(0,4) + "…" + address.slice(-4),
      category: "C", enabled: true, stake_multiplier: 1,
      probe_source: "DISCOVERY_OBSERVE_ONLY",
      scan_count: Number(c.scan_count),
      distinct_mints: Number(c.distinct_mints),
      buy_sol_total: Number(c.buy_sol_total),
      last_seen_at: c.last_seen_at
    });
  }
  eligible.sort((a,b) =>
    b.scan_count - a.scan_count ||
    b.distinct_mints - a.distinct_mints ||
    b.buy_sol_total - a.buy_sol_total ||
    b.last_seen_at.localeCompare(a.last_seen_at) ||
    a.address.localeCompare(b.address));
  return eligible.slice(0, DISCOVERY_PROBE_MAX);
}
