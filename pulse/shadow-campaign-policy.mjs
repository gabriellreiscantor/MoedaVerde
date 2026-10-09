// Browser + Node pure policy: progress means REAL persisted SHADOW research,
// not synthetic demo signals. All P/L is still modeled and costs incomplete.
export const SHADOW_CAMPAIGN_TARGET = 30;
export const SHADOW_CAMPAIGN_MAX_WINDOWS = 6;

export function summarizeShadowCampaign(report, closedTotal, openTotal) {
  if (!report || report.ok !== true || !Array.isArray(report.trades)) {
    throw new TypeError("Authenticated SHADOW report is required");
  }
  if (!Number.isInteger(closedTotal) || closedTotal < 0 ||
      !Number.isInteger(openTotal) || openTotal < 0) {
    throw new RangeError("Invalid database trade counts");
  }
  // This endpoint reads the most recent 100 trades; never count more than
  // what is genuinely present with an observed exit tick and delay sample.
  const qualified=report.trades.filter(t => t?.status === "CLOSED" &&
    t.modeled_exit_ready === true &&
    Number(t.valid_delay_points) > 0);
  const qualifiedCount=new Set(qualified.map(t=>String(t.trade_id||"")).filter(Boolean)).size;
  return {
    closedTotal,
    openTotal,
    qualifiedCount,
    target:SHADOW_CAMPAIGN_TARGET,
    remaining:Math.max(0,SHADOW_CAMPAIGN_TARGET-qualifiedCount),
    targetReached:qualifiedCount>=SHADOW_CAMPAIGN_TARGET,
    reportWindowLimit:100,
    costsComplete:false,
    sampleDefinition:"CLOSED_WITH_EXIT_TICK_AND_DELAY_QUOTE",
    warning:"Preliminary SHADOW-only sample; missing complete executable-route and network costs."
  };
}

export function shouldContinueShadowCampaign({
  windowsCompleted, stopRequested, pageVisible, sameUser, qualifiedCount,
  maxWindows=SHADOW_CAMPAIGN_MAX_WINDOWS, stopOnTarget=true
}) {
  if (stopRequested) return {continue:false,reason:"STOP_REQUESTED"};
  if (!pageVisible) return {continue:false,reason:"PAGE_NOT_VISIBLE"};
  if (!sameUser) return {continue:false,reason:"AUTH_SESSION_CHANGED"};
  if (!Number.isInteger(windowsCompleted) || windowsCompleted < 0 ||
      !Number.isInteger(maxWindows) || maxWindows < 1) {
    return {continue:false,reason:"INVALID_WINDOW_COUNT"};
  }
  if (stopOnTarget && qualifiedCount >= SHADOW_CAMPAIGN_TARGET) return {continue:false,reason:"TARGET_REACHED"};
  if (windowsCompleted >= maxWindows) return {continue:false,reason:"BATCH_LIMIT_REACHED"};
  return {continue:true,reason:"CONTINUE"};
}
