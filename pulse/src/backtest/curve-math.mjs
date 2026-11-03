// pump.fun bonding-curve math (constant product on virtual reserves), as in
// @pump-fun/pump-sdk bondingCurve.ts. Fees use the bps charged at that moment
// (from the TradeEvent): on a buy they are paid on top of the SOL that enters
// the curve, on a sell they are taken from the SOL that leaves it.
const BPS = 10000n;

export function buyOnCurve(budgetLamports, vSol, vTok, feeBps) {
  if (budgetLamports <= 0n || vSol <= 0n || vTok <= 0n) return null;
  const solIn = (budgetLamports * BPS) / (BPS + feeBps);
  const tokens = (solIn * vTok) / (vSol + solIn);
  if (tokens <= 0n) return null;
  return { tokens, solIn, fee: budgetLamports - solIn };
}

export function sellOnCurve(tokens, vSol, vTok, feeBps) {
  if (tokens <= 0n || vSol <= 0n || vTok <= 0n) return null;
  const gross = (tokens * vSol) / (vTok + tokens);
  const fee = (gross * feeBps + BPS - 1n) / BPS;
  return { net: gross - fee, gross, fee };
}
