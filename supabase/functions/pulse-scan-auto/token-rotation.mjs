// Deterministic, read-only discovery rotation for the PumpDev SHADOW scanner.
// More launches can be sampled sequentially without exceeding the provider
// anonymous allowance of 5 total subscriptions (conservatively count new-token stream).
export const DEFAULT_ROTATION = Object.freeze({
  maxConcurrent: 4, // conservative allowance: 1 separate new-token subscription
  minDwellMs: 7000,
  minIntervalMs: 2000,
  maxPending: 30,
  maxPendingAgeMs: 9000,
});

export function createTokenRotation(options = {}) {
  const config = { ...DEFAULT_ROTATION, ...options };
  for (const key of Object.keys(DEFAULT_ROTATION)) {
    if (!Number.isInteger(config[key]) || config[key] < 1) throw new RangeError("invalid " + key);
  }
  const active = new Map();
  const pending = new Map();
  const seen = new Set();
  const everSubscribed = new Set();
  const completed = [];
  let lastRotationMs = -Infinity;
  let droppedPending = 0;
  let swaps = 0;

  function validMint(mint) {
    return typeof mint === "string" && mint.length > 0 && mint.length < 100;
  }
  function subscribe(mint, nowMs) {
    active.set(mint, nowMs);
    everSubscribed.add(mint);
    return { subscribe: [mint], unsubscribe: [] };
  }
  function onLaunch(mint, nowMs) {
    if (!validMint(mint) || !Number.isFinite(nowMs) || nowMs < 0) return {subscribe:[],unsubscribe:[]};
    if (seen.has(mint)) return {subscribe:[],unsubscribe:[]};
    seen.add(mint);
    if (active.size < config.maxConcurrent) return subscribe(mint, nowMs);
    pending.set(mint, nowMs);
    while (pending.size > config.maxPending) {
      const oldest = pending.keys().next().value;
      pending.delete(oldest); droppedPending++;
    }
    return {subscribe:[],unsubscribe:[]};
  }
  function rotate(nowMs) {
    if (!Number.isFinite(nowMs) || nowMs < 0) return {subscribe:[],unsubscribe:[]};
    for (const [mint, added] of pending) {
      if (nowMs - added > config.maxPendingAgeMs) { pending.delete(mint); droppedPending++; }
    }
    if (!pending.size || nowMs - lastRotationMs < config.minIntervalMs) {
      return {subscribe:[],unsubscribe:[]};
    }
    let retiredMint = null, retiredAt = Infinity;
    for (const [mint, started] of active) {
      if (nowMs - started >= config.minDwellMs && started < retiredAt) {
        retiredMint = mint; retiredAt = started;
      }
    }
    if (!retiredMint) return {subscribe:[],unsubscribe:[]};
    // Freshest launch gets the next slot. A buffered mint is not treated as
    // watched before the provider receives an actual subscription request.
    const [nextMint] = [...pending.keys()].slice(-1);
    pending.delete(nextMint);
    active.delete(retiredMint);
    completed.push({mint:retiredMint, started_ms:retiredAt, stopped_ms:nowMs});
    lastRotationMs = nowMs; swaps++;
    const action = subscribe(nextMint, nowMs);
    action.unsubscribe.push(retiredMint);
    return action;
  }
  function snapshot(nowMs) {
    return {
      unique_launches_seen:seen.size, unique_tokens_subscribed:everSubscribed.size,
      concurrent_subscriptions:active.size, max_concurrent:config.maxConcurrent,
      rotations:swaps, pending_launches:pending.size,
      launches_not_subscribed:seen.size - everSubscribed.size,
      pending_dropped_or_expired:droppedPending,
      coverage_ratio_of_seen:seen.size ? everSubscribed.size / seen.size : 0,
      monitored_ms_total:completed.reduce((s,x)=>s+x.stopped_ms-x.started_ms,0) +
        [...active.values()].reduce((s,start)=>s+Math.max(0,nowMs-start),0),
      active_mints:[...active.keys()], subscribed_mints:[...everSubscribed],
    };
  }
  return {
    onLaunch,rotate,snapshot,
    isActive:mint=>active.has(mint),
    activeMints:()=>[...active.keys()],
  };
}
