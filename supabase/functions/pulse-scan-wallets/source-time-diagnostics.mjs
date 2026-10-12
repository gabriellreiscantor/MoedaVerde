// OBSERVATIONAL ONLY. Wall-clock delta is not feed/network/chain latency.
const FIELDS = Object.freeze(["timestamp", "time", "blockTime", "eventTime", "createdAt"]);
const EPOCH_S_MIN = 946684800;  // 2000-01-01
const EPOCH_S_MAX = 4102444800; // 2100-01-01, exclusive
const EPOCH_MS_MIN = EPOCH_S_MIN * 1000;
const EPOCH_MS_MAX = EPOCH_S_MAX * 1000;

function parseSourceTime(value) {
  let parsed;
  let unit;
  if (typeof value === "number" && Number.isFinite(value)) parsed = value;
  else if (typeof value === "string" && value.trim()) {
    const text = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(text)) parsed = Number(text);
    else if (/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(text)) {
      const isoMs = Date.parse(text);
      if (Number.isFinite(isoMs) && isoMs >= EPOCH_MS_MIN && isoMs < EPOCH_MS_MAX)
        return {ms:isoMs,unit:"iso8601_with_timezone",resolution_ms:1};
      return null;
    } else return null;
  } else return null;
  if (!Number.isFinite(parsed)) return null;
  if (parsed >= EPOCH_S_MIN && parsed < EPOCH_S_MAX) unit = "epoch_seconds";
  else if (parsed >= EPOCH_MS_MIN && parsed < EPOCH_MS_MAX) unit = "epoch_milliseconds";
  else return null;
  const ms = unit === "epoch_seconds" ? Math.round(parsed * 1000) : Math.round(parsed);
  return {ms,unit,resolution_ms:unit === "epoch_seconds" && Number.isInteger(parsed) ? 1000 : 1};
}

export function diagnoseSourceTime(raw, receivedAtMs) {
  const field = FIELDS.find(key => raw && typeof raw === "object" && raw[key] !== undefined && raw[key] !== null);
  const record = {
    field:field??null, raw_value:field ? raw[field] : null,
    unit:null,source_ms:null,resolution_ms:null, signed_clock_delta_ms:null,
    clock_status:"MISSING", source_semantics:field === "blockTime" ? "BLOCK_TIME_NOT_EMISSION" : "UNKNOWN",
    clocks_calibrated:false,feed_latency_proven:false
  };
  if (!field) return record;
  const parsed = parseSourceTime(raw[field]);
  if (!parsed){record.clock_status="INVALID_SOURCE_TIMESTAMP";return record;}
  record.unit=parsed.unit;
  record.source_ms=parsed.ms;
  record.resolution_ms=parsed.resolution_ms;
  if (!Number.isSafeInteger(receivedAtMs) || receivedAtMs < EPOCH_MS_MIN || receivedAtMs >= EPOCH_MS_MAX) {
    record.clock_status="INVALID_RECEIPT_CLOCK";return record;
  }
  const delta=receivedAtMs - parsed.ms;
  record.signed_clock_delta_ms=delta;
  record.clock_status=delta < -2000 ? "FUTURE_SOURCE_CLOCK" : delta < 0 ? "CLOCK_SKEW_UNVERIFIED" :
    delta > 86_400_000 ? "LARGE_SOURCE_CLOCK_DELTA" : "UNVERIFIED_WALL_CLOCK_DELTA";
  return record;
}

// Bounded aggregate only; no raw addresses, full payloads, or credentials.
export function createSourceTimeAudit() {
  const status_counts=Object.create(null),field_counts=Object.create(null),unit_counts=Object.create(null);
  let observed=0,first_signed_delta_ms=null,last_signed_delta_ms=null;
  return {
    record(raw, receivedAtMs) {
      const evidence=diagnoseSourceTime(raw,receivedAtMs);
      observed++;
      status_counts[evidence.clock_status]=(status_counts[evidence.clock_status]??0)+1;
      const field=evidence.field??"missing";
      field_counts[field]=(field_counts[field]??0)+1;
      const unit=evidence.unit??"unresolved";
      unit_counts[unit]=(unit_counts[unit]??0)+1;
      if(evidence.signed_clock_delta_ms!==null){
        if(first_signed_delta_ms===null)first_signed_delta_ms=evidence.signed_clock_delta_ms;
        last_signed_delta_ms=evidence.signed_clock_delta_ms;
      }
      return evidence;
    },
    snapshot() {
      return {
        version:"SOURCE_TIME_DIAGNOSTICS_V1",observed_events:observed,
        status_counts:{...status_counts},field_counts:{...field_counts},unit_counts:{...unit_counts},
        first_signed_clock_delta_ms:first_signed_delta_ms,last_signed_clock_delta_ms:last_signed_delta_ms,
        clock_calibration_proven:false,feed_latency_proven:false,
        limitations:"These are raw clock differences, not chain-to-feed or actionable copy latency. Missing/negative timestamps never become zero latency."
      };
    }
  };
}
