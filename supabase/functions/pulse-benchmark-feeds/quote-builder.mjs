// Pure SHADOW curve-entry model. No RPC, provider calls, order signing or sends.
import {getQuoteReserveEvidence} from "./quote-diagnostics.mjs";
export function modelShadowCurveEntry(event,stakeMultiplier=1){
 const evidence=getQuoteReserveEvidence(event);
 if(evidence.status!=="VALID_RESERVES")return null;
 const vSolRaw=evidence.vSolRaw,vTokensRaw=evidence.vTokensRaw;
 const feeRate=0.0125;
 const stakeSol=Math.max(0.01,0.1*(Number.isFinite(stakeMultiplier)?stakeMultiplier:1));
 const spotPrice=(vSolRaw/1e9)/(vTokensRaw/1e6);
 // Sizing scenarios reuse the SAME received curve reserves: no backfilled
 // prices, separate exit policy, executable order or post-migration model.
 const scenario=(size)=>{
  const lamports=size*1e9*(1-feeRate);
  const tokensRaw=vTokensRaw-(vSolRaw*vTokensRaw)/(vSolRaw+lamports);
  const available=event.raw?.realTokenReserves;
  const limited=available!=null&&Number.isFinite(Number(available))&&
   Number(available)>=0&&tokensRaw>Number(available);
  if(!Number.isFinite(tokensRaw)||tokensRaw<=0||limited)
   return {stake_sol:size,status:"INSUFFICIENT_OR_UNVERIFIED_REAL_CURVE_LIQUIDITY",
    entry_tokens:null,price_impact_pct:null};
  const tokens=tokensRaw/1e6,averagePrice=size/tokens;
  const impact=(averagePrice/spotPrice-1)*100;
  if(![tokens,averagePrice,impact].every(Number.isFinite)||tokens<=0||
      averagePrice<=0)return {stake_sol:size,status:"INVALID_MODEL",
       entry_tokens:null,price_impact_pct:null};
  return {stake_sol:size,status:"OBSERVED_CURVE_MODEL_ONLY",
   entry_tokens:tokens,price_impact_pct:impact};
 };
 const own=scenario(stakeSol);
 if(own.status!=="OBSERVED_CURVE_MODEL_ONLY")return null;
 const entryTokens=own.entry_tokens,simulatedPrice=stakeSol/entryTokens,
  impactPct=own.price_impact_pct;
 return {
  signal_signature:event.signature,wallet:event.wallet,mint:event.mint,
  status:"OPEN",quote_provider:event.provider,
  quote_method:"pump_curve_reserves_v1",shadow_stake_sol:stakeSol,
  entry_event_received_ts:new Date(event.receivedTsMs).toISOString(),
  entry_ts:new Date(event.receivedTsMs).toISOString(),entry_delay_ms:0,
  entry_tokens:entryTokens,entry_spot_price_sol:spotPrice,
  entry_simulated_price_sol:simulatedPrice,
  entry_protocol_fee_rate:feeRate,entry_protocol_fee_sol:stakeSol*feeRate,
  entry_price_impact_pct:impactPct,entry_vsol_raw:vSolRaw,
  entry_vtokens_raw:vTokensRaw,cost_model_status:"PARTIAL",
  metadata:{
   shadow_only:true,base_shadow_stake_sol:0.1,stake_multiplier:stakeMultiplier,
   token_decimals_assumed:6,quote_state:"post_observed_big_player_trade",
   quote_mint_verified:event.raw?.quoteMint===undefined?"LEGACY_UNSPECIFIED":String(event.raw.quoteMint),
   reserve_evidence_source:evidence.reserveSource,
   quote_route:"CURVE_SOL_OBSERVED",
   quote_route_provenance:event.raw?.source??"RAW_BONDING_CURVE_RESERVES",
   price_model_status:"OBSERVED_RESERVES_ESTIMATE_NOT_EXECUTABLE",
   size_sensitivity:{
    status:"SAME_RECEIVED_RESERVES_MODEL_ONLY",
    scenarios:[0.01,0.05,0.1].map(scenario),
    no_independent_arrival_quote:true,
    no_verified_sell_route:true
   },
   protocol_fee_source:"pump.fun/docs/fees",
   network_priority_fees_included:false
  }
 };
}
