// Pulse SHADOW-only admission gate.
// Count reserved mint slots conservatively across the 30s observation window;
// a slot stays reserved even when its in-window trade closes.
export const MAX_SHADOW_POSITIONS = 3;

export function decideShadowCopy({
  side, category, mintAlreadyReserved, reservedMintCount,
  maxPositions = MAX_SHADOW_POSITIONS,
} = {}) {
  if (!Number.isInteger(reservedMintCount) || reservedMintCount < 0 ||
      !Number.isInteger(maxPositions) || maxPositions < 1) {
    throw new RangeError("Invalid shadow reservation counts");
  }
  if (side !== "BUY") return { decision: "SKIP", skipReason: "NOT_BUY" };
  if (mintAlreadyReserved) return { decision: "SKIP", skipReason: "POSITION_ALREADY_OPEN" };
  if (category === "C") return { decision: "SKIP", skipReason: "OBSERVE_ONLY_CATEGORY_C" };
  if (category !== "B") return { decision: "SKIP", skipReason: "CATEGORY_NOT_ELIGIBLE" };
  if (reservedMintCount >= maxPositions) {
    return { decision: "SKIP", skipReason: "MAX_OPEN_SHADOW_POSITIONS" };
  }
  return { decision: "PASS", skipReason: null };
}
