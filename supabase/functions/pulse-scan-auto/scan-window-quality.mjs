// Conservative SHADOW scan integrity gate. This does not prove full market/feed coverage.
export const SCAN_CONNECT_GRACE_MS = 5000;

export function assessScanWindow({
  startedAtMs, finishedAtMs, durationMs, connectedAtMs = null,
  disconnectedAtMs = null, openAtEnd = false, controlErrors = []
} = {}) {
  const issues = [];
  const validTiming = [startedAtMs, finishedAtMs, durationMs].every(Number.isFinite) && durationMs > 0;
  const connectedOnce = Number.isFinite(connectedAtMs);
  const startupDelayMs = validTiming && connectedOnce ? connectedAtMs - startedAtMs : null;
  if (!validTiming) issues.push("INVALID_WINDOW_TIMING");
  if (!connectedOnce) issues.push("NEVER_CONNECTED");
  else if (startupDelayMs < 0 || startupDelayMs > SCAN_CONNECT_GRACE_MS)
    issues.push("CONNECTION_STARTUP_GAP");
  if (validTiming && finishedAtMs < startedAtMs + durationMs - 250)
    issues.push("WINDOW_TRUNCATED");
  if (validTiming && Number.isFinite(disconnectedAtMs) &&
      disconnectedAtMs < startedAtMs + durationMs - 250)
    issues.push("EARLY_DISCONNECT");
  if (!openAtEnd) issues.push("NOT_OPEN_AT_WINDOW_END");
  if (!Array.isArray(controlErrors) || controlErrors.length > 0) issues.push("PROVIDER_CONTROL_ERRORS");
  return {
    complete: issues.length === 0,
    status: issues.length === 0 ? "WINDOW_OBSERVED_NO_CONTROL_ERRORS" : "INCOMPLETE_WINDOW",
    connected_once: connectedOnce,
    startup_delay_ms: startupDelayMs,
    first_connection_at: connectedOnce ? new Date(connectedAtMs).toISOString() : null,
    early_disconnect_at: Number.isFinite(disconnectedAtMs) ? new Date(disconnectedAtMs).toISOString() : null,
    open_at_window_end: openAtEnd,
    control_error_count: Array.isArray(controlErrors) ? controlErrors.length : null,
    issues,
    subscriptions_acknowledged: false, // The feed's ACK scope is not independently proven.
    full_market_coverage_proven: false,
  };
}
