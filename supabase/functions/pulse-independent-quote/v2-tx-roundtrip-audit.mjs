// Strictly read-only V2 research bridge between a taker-specific BUY preview
// and fresh, quote-only hypothetical SELL routes. This is NOT execution or P/L.
export const V2_TX_ROUNDTRIP_AUDIT_VERSION="V2_TX_ROUNDTRIP_AUDIT_V1";
const positiveRaw=x=>typeof x==="string"&&/^[1-9][0-9]*$/.test(x)&&
 BigInt(x)<=18446744073709551615n;
const toSol=n=>{
 const negative=n<0n,a=negative?-n:n;
 return (negative?"-":"")+(a/1000000000n)+"."+
  String(a%1000000000n).padStart(9,"0");
};
const invalid=reason=>({version:V2_TX_ROUNDTRIP_AUDIT_VERSION,
 status:"BLOCKED",reason,costsComplete:false,executable:false,
 approvedForTrading:false,fillVerified:false,trade_executed:false});
export function validateProspectiveMinimumBuyOutput(raw,expected){
 if(!positiveRaw(raw)||!positiveRaw(expected))return null;
 return BigInt(raw)<BigInt(expected)?raw:null;
}
export function buildV2TxRoundtripAudit({
 buyPreview,buyOrderAmountRaw,buyExpectedTokensRaw,
 sellQuote=null,sellAt=null,buyPreviewAt=null,
 sellMinQuote=null,sellMinAt=null,buyMinTokensRaw=null,
 nowMs=Date.now()
}={}){
 if(buyPreview?.status!=="UNSIGNED_TRANSACTION_RESEARCH_ONLY"||
  buyPreview?.rpc_simulation?.status!=="SIMULATED_WITHOUT_RPC_ERROR")
  return invalid("BUY_SIMULATION_NOT_VERIFIED");
 if(!positiveRaw(buyOrderAmountRaw)||!positiveRaw(buyExpectedTokensRaw)||
  buyPreview.quote_out_raw!==buyExpectedTokensRaw)
  return invalid("BUY_INPUTS_NOT_PROVEN_BY_PREVIEW");
 const feeRaw=buyPreview?.rpc_fee_for_message?.lamports;
 if(buyPreview.rpc_fee_for_message?.status!=="RPC_FEE_ESTIMATED_FOR_THIS_MESSAGE"||
  typeof feeRaw!=="string"||!/^(0|[1-9][0-9]*)$/.test(feeRaw)||
  BigInt(feeRaw)>100000000n)
  return invalid("BUY_RPC_MESSAGE_FEE_UNAVAILABLE");
 const start=Date.parse(buyPreviewAt||""),end=Date.parse(sellAt||"");
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||
  end-start>10000||!Number.isFinite(nowMs)||nowMs-end>5000||
  nowMs<end-2000)
  return invalid("EXIT_QUOTE_NOT_FRESH_RELATIVE_TO_BUY_PREVIEW");
 if(sellQuote?.status!=="V2_QUOTE_INDICATIVE"||
  sellQuote.in_raw!==buyExpectedTokensRaw||
  !positiveRaw(sellQuote.out_raw)||!positiveRaw(sellQuote.min_out_raw)||
  BigInt(sellQuote.min_out_raw)>BigInt(sellQuote.out_raw))
  return invalid("EXIT_QUOTE_NOT_VERIFIED");
 const stake=BigInt(buyOrderAmountRaw),fee=BigInt(feeRaw);
 const sell=BigInt(sellQuote.out_raw),sellMin=BigInt(sellQuote.min_out_raw);
 // Assumed 5000 lamports is illustrative ONLY; not a verified future SELL fee.
 const exitBaseHypothesis=5000n;
 const spreadAfterBuyFee=sell-stake-fee;
 const spreadAfterBuyFeeAndHypotheticalExitBase=spreadAfterBuyFee-exitBaseHypothesis;
 const minOutput=validateProspectiveMinimumBuyOutput(buyMinTokensRaw,buyExpectedTokensRaw);
 const minTime=Date.parse(sellMinAt||"");
 const minQuoteValid=Boolean(minOutput&&sellMinQuote?.status==="V2_QUOTE_INDICATIVE"&&
  sellMinQuote.in_raw===minOutput&&positiveRaw(sellMinQuote.out_raw)&&
  positiveRaw(sellMinQuote.min_out_raw)&&
  BigInt(sellMinQuote.min_out_raw)<=BigInt(sellMinQuote.out_raw)&&
  Number.isFinite(minTime)&&minTime>=end&&minTime-start<=10000&&
  nowMs-minTime<=5000);
 const rangeStatus=minQuoteValid?"EXPECTED_AND_MINIMUM_BUY_QUOTES":
  minOutput?"MINIMUM_BUY_EXIT_NOT_VERIFIED":"BUY_MINIMUM_NOT_VERIFIED";
 return {
  version:V2_TX_ROUNDTRIP_AUDIT_VERSION,
  status:"PARTIAL_BUY_SIMULATED_SELL_INDICATIVE",
  coverage:rangeStatus,
  buy:{
   execution:"UNSIGNED_RPC_SIMULATION_ONLY",
   input_sol:toSol(stake),
   estimated_message_fee_lamports:String(fee),
   estimated_message_fee_sol:toSol(fee),
   compute_units_consumed:buyPreview.rpc_simulation.compute_units_consumed,
   expected_token_units_raw:buyExpectedTokensRaw,
   minimum_buy_token_units_raw:minOutput,
   // Router fee/impact can already be reflected in the quoted token amount.
   venue_fees:"IMPLICIT_IN_JUPITER_QUOTE_NOT_ITEMIZED"
  },
  hypothetical_exit:{
   execution:"QUOTE_ONLY_NO_TOKEN_HOLDINGS_VERIFIED",
   router:sellQuote.router,
   expected_sol:toSol(sell),
   quote_minimum_sol:toSol(sellMin),
   slippage_bps:sellQuote.slippage_bps,
   quoted_at:new Date(end).toISOString(),
   min_buy_exit_router:minQuoteValid?sellMinQuote.router:null,
   min_buy_exit_expected_sol:minQuoteValid?toSol(BigInt(sellMinQuote.out_raw)):null,
   min_buy_exit_minimum_sol:minQuoteValid?toSol(BigInt(sellMinQuote.min_out_raw)):null,
   min_buy_exit_status:rangeStatus
  },
  indicative_spread:{
   before_external_fees_sol:toSol(sell-stake),
   after_estimated_buy_message_fee_sol:toSol(spreadAfterBuyFee),
   after_buy_fee_and_hypothetical_exit_base_sol:
    toSol(spreadAfterBuyFeeAndHypotheticalExitBase),
   exit_base_fee_assumption_lamports:"5000",
   assumption_status:"NOT_OBSERVED_NOT_GUARANTEED",
   minimum_exit_threshold_spread_under_same_fee_assumptions_sol:
    toSol(sellMin-stake-fee-exitBaseHypothesis),
   note:"The 5000-lamport SELL assumption is not a measured fee and cannot establish full net P/L."
  },
  missing:["SELL_TRANSACTION_MESSAGE_FEE","SELL_SIMULATION_WITH_TOKENS",
   "TOKEN_2022_TRANSFER_FEE_BY_ROUTE","ATA_RENT_OR_REFUND",
   "PRIORITY_FEE_AND_JITO_TIP","FAILED_TX_FEES",
   "REALIZED_SLIPPAGE","BLOCK_INCLUSION_AND_MEV"],
  price_is_indicative:true,costsComplete:false,executable:false,
  fillVerified:false,approvedForTrading:false,trade_executed:false,
  note:"No BUY/SELL executed or signed. Selling imaginary token output is a quote only. Real exit would require a future refreshed quote and owned tokens."
 };
}
