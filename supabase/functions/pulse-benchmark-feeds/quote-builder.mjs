// Pure SHADOW curve-entry model. No RPC, provider calls, order signing or sends.
import {getQuoteReserveEvidence} from "./quote-diagnostics.mjs";
export function modelShadowCurveEntry(event,stakeMultiplier=1){
 const evidence=getQuoteReserveEvidence(event);
 if(evidence.status!=="VALID_RESERVES")return null;
 const vSolRaw=evidence.vSolRaw,vTokensRaw=evidence.vTokensRaw;
 const feeRate=0.0125;
 const stakeSol=Math.max(0.01,0.1*(Number.isFinite(stakeMultiplier)?stakeMultiplier:1));
 const effectiveLamports=stakeSol*1e9*(1-feeRate);
 const k=vSolRaw*vTokensRaw;
 const tokensOutRaw=vTokensRaw-k/(vSolRaw+effectiveLamports);
 if(!Number.isFinite(tokensOutRaw)||tokensOutRaw<=0)return null;
 const entryTokens=tokensOutRaw/1e6;
 const spotPrice=(vSolRaw/1e9)/(vTokensRaw/1e6);
 const simulatedPrice=stakeSol/entryTokens;
 const impactPct=(simulatedPrice/spotPrice-1)*100;
 if(![entryTokens,spotPrice,simulatedPrice,impactPct].every(Number.isFinite)||
   !(spotPrice>0&&simulatedPrice>0))return null;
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
   protocol_fee_source:"pump.fun/docs/fees",
   network_priority_fees_included:false
  }
 };
}
