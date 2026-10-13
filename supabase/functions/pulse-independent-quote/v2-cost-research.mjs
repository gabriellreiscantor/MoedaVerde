// Read-only Jupiter V2 research cost ledger. No signer, wallet, or order handling.
// Quote output already reflects the chosen swap route's quoted economics;
// never subtract feeBps or any hypothetical Pump.fun fee a second time.
export const V2_COST_RESEARCH_VERSION = "V2_COST_RESEARCH_V1";
const strictlyPositive = x => typeof x === "string" && /^[1-9][0-9]*$/.test(x);
const signedInteger = x => typeof x === "string" && /^-?(0|[1-9][0-9]*)$/.test(x);
const sol = n => {
  const neg = n < 0n;
  const a = neg ? -n : n;
  return (neg ? "-" : "") + (a / 1000000000n) + "." + (a % 1000000000n).toString().padStart(9, "0");
};
const blocked = reason => ({
  version:V2_COST_RESEARCH_VERSION, status:"BLOCKED", reason,
  costsComplete:false, executable:false, fillVerified:false,
  approvedForTrading:false
});

export function buildV2CostResearch(quote){
  if (quote?.status !== "V2_TWO_INDICATIVE_QUOTES") return blocked("QUOTE_PAIR_NOT_VALIDATED");
  if (!strictlyPositive(quote.sell_sol_raw) || !strictlyPositive(quote.sell_min_sol_raw) ||
      !signedInteger(quote.roundtrip_diff_lamports) ||
      typeof quote.stake_sol !== "number" || ![0.01,0.05,0.1].includes(quote.stake_sol))
    return blocked("QUOTE_COST_FIELDS_INVALID");
  const spend = BigInt(Math.round(quote.stake_sol * 1000000000));
  const sell = BigInt(quote.sell_sol_raw), minSell = BigInt(quote.sell_min_sol_raw);
  if (minSell > sell || sell-spend !== BigInt(quote.roundtrip_diff_lamports))
    return blocked("QUOTE_AMOUNTS_INCONSISTENT");

  // Documented Solana default (5000 lamports/signature), not measured from
  // assembled transactions. Two single-signature legs are only an illustration.
  const basePerLeg = 5000n;
  const cases = [
    ["BASE_ONLY_HYPOTHESIS",0n],
    ["BASE_PLUS_20000_PRIORITY_HYPOTHESIS",20000n],
    ["BASE_PLUS_100000_PRIORITY_HYPOTHESIS",100000n]
  ];
  const scenarios = cases.map(([name,additionalPriority])=>{
    const hypotheticalExternalCost = basePerLeg*2n + additionalPriority;
    return {
      name, classification:"HYPOTHETICAL_NOT_OBSERVED",
      base_fee_two_single_signature_legs_sol:sol(basePerLeg*2n),
      priority_fee_both_legs_total_sol:sol(additionalPriority),
      additional_cost_sol:sol(hypotheticalExternalCost),
      quote_out_minus_stake_after_hypothesis_sol:sol(sell-spend-hypotheticalExternalCost),
      min_sell_threshold_after_hypothesis_sol:sol(minSell-spend-hypotheticalExternalCost),
      still_excludes:["ATA_RENT", "TRANSFER_FEES", "JITO_TIP", "FAILED_TRANSACTIONS", "MEV", "REALIZED_SLIPPAGE"]
    };
  });
  return {
    version:V2_COST_RESEARCH_VERSION,status:"PARTIAL",execution_status:"FILL_NOT_VERIFIED",
    source:"TWO_SEQUENTIAL_JUPITER_V2_QUOTE_ONLY_RESPONSES",
    spend_sol:sol(spend),hypothetical_sell_sol:sol(sell),
    hypothetical_sell_min_threshold_sol:sol(minSell),
    indicative_quote_roundtrip_difference_sol:sol(sell-spend),
    indicative_min_sell_threshold_difference_sol:sol(minSell-spend),
    included_in_quoted_amounts:{
      status:"REFLECTED_IN_QUOTE_NOT_ITEMIZED",
      items:["VENUE_PRICE_AND_IMPACT", "POTENTIAL_EMBEDDED_SWAP_FEES"],
      warning:"Jupiter feeBps is not the pool's total fee; do not subtract it again."
    },
    external_costs:{
      base_network_fee:{status:"DOCUMENTED_DEFAULT_NOT_TRANSACTION_VERIFIED",lamports_per_signature:"5000",assumed_signatures_per_leg:1},
      priority_fee:{status:"MISSING"},jito_tip:{status:"MISSING"},
      ata_creation_rent:{status:"MISSING_RECOVERABLE_VS_SPENT_UNKNOWN"},
      token2022_transfer_fee:{status:"MISSING_TOKEN_PROGRAM_UNCHECKED"},
      compute_units:{status:"MISSING"},failure_fee:{status:"MISSING"},
      mev_and_inclusion_slippage:{status:"MISSING"}
    },
    scenarios, costsComplete:false,executable:false,fillVerified:false,
    approvedForTrading:false,trade_executed:false,
    note:"No transaction was assembled, simulated, signed or submitted. Quoted minimum is not an end-to-end guaranteed exit. Requote at the actual exit trigger."
  };
}
