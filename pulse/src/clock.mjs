export function wallNowMs() {
  return Date.now();
}

export function monoNowNs() {
  return process.hrtime.bigint();
}

export function elapsedMs(startNs, endNs = monoNowNs()) {
  return Number(endNs - startNs) / 1e6;
}

export function isoFromMs(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
