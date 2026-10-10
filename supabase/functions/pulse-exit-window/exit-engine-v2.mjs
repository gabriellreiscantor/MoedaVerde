// Exit Engine V2 experimental: one pure evaluator for both SHADOW observation paths.
// Existing V1 thresholds are frozen: NO parameter fitting to the small live sample.
// A sparse trade tick is NOT an executable fill, and an absent tick is NOT a stop.
// This same source is mirrored in benchmark and manual Exit Edge Functions.
import {getQuoteReserveEvidence} from "./quote-diagnostics.mjs";
export const EXIT_V2_RULE_VERSION="EXIT_V2_EXP";
export const EXIT_V2_RULES=Object.freeze({
 hardStopPct:-8,takeProfitPct:12,trailingActivationPct:6,trailingGivebackPct:3,
 timeStopMs:20000,timeStopMinNetPct:2,maxOpenPositions:3
});
const number=v=>v===null||v===undefined||v===""?null:
  (Number.isFinite(Number(v))?Number(v):null);
const reject=reason=>({status:"REJECTED_TICK",reject_reason:reason,exit_reason:null,
 modeled_pnl_sol:null,execution_proven:false});
export function evaluateExitV2(position,raw,receivedTsMs){
 if(position?.status!=="OPEN")return reject("NOT_OPEN");
 if(!Number.isSafeInteger(receivedTsMs)||receivedTsMs<0)return reject("INVALID_TICK_TIMESTAMP");
 const entryTs=Date.parse(String(position.entry_ts||""));
 if(!Number.isFinite(entryTs)||receivedTsMs<entryTs)return reject("BEFORE_ENTRY_OR_BAD_TIMESTAMP");
 const last=position.last_mark_ts==null?null:Date.parse(String(position.last_mark_ts));
 if(position.last_mark_ts!=null&&(!Number.isFinite(last)||receivedTsMs<=last))
   return reject("STALE_OR_OUT_OF_ORDER_TICK");
 // Only trade events may mark a SHADOW exit. Unknown legacy txType remains
 // observable, but explicit non-trade events (create, liquidity etc.) are denied.
 const type=String(raw?.txType||"").toLowerCase();
 if(type && type!=="buy"&&type!=="sell")return reject("NON_SWAP_TICK");
 const tickSignature=String(raw?.signature||raw?.txSignature||raw?.tx||"").trim();
 if(tickSignature&&tickSignature===String(position.signal_signature||""))
   return reject("OWN_ENTRY_TICK");
 const seen=position.metadata?.exit_v2_experimental?.recent_tick_signatures;
 if(tickSignature&&Array.isArray(seen)&&seen.includes(tickSignature))
   return reject("DUPLICATE_TRADE_SIGNATURE");
 if(raw?.tokenDecimals!=null&&Number(raw.tokenDecimals)!==6)
   return reject("TOKEN_DECIMALS_NOT_SIX");
 const evidence=getQuoteReserveEvidence({provider:"pumpdev",raw});
 if(evidence.status!=="VALID_RESERVES")return reject(evidence.status);
 const entryTokens=number(position.entry_tokens),stake=number(position.shadow_stake_sol),
 fee=number(position.entry_protocol_fee_rate),vSol=evidence.vSolRaw,vTokens=evidence.vTokensRaw;
 if(!(entryTokens>0&&stake>0&&fee!==null&&fee>=0&&fee<1))return reject("INVALID_ENTRY_OR_FEE");
 const rawTokens=entryTokens*1e6; // Explicit 6-decimal assumption, not verified on-chain.
 if(!Number.isFinite(rawTokens)||rawTokens<=0)return reject("INVALID_TOKEN_DECIMALS");
 const grossOut=(vSol*rawTokens/(vTokens+rawTokens))/1e9;
 if(!Number.isFinite(grossOut)||grossOut<=0)return reject("INVALID_EXIT_QUOTE");
 const exitFee=grossOut*fee,netOut=grossOut-exitFee,netPnl=netOut-stake,
  pct=100*netPnl/stake;
 if(![exitFee,netOut,netPnl,pct].every(Number.isFinite))return reject("INVALID_EXIT_MATH");
 const previousMfe=number(position.max_favorable_excursion_pct);
 const previousMae=number(position.max_adverse_excursion_pct);
 const mfe=previousMfe===null?pct:Math.max(previousMfe,pct);
 const mae=previousMae===null?pct:Math.min(previousMae,pct);
 const ageMs=receivedTsMs-entryTs;
 let reason=null;
 if(pct<=EXIT_V2_RULES.hardStopPct)reason="HARD_STOP";
 else if(pct>=EXIT_V2_RULES.takeProfitPct)reason="TAKE_PROFIT";
 else if(mfe>=EXIT_V2_RULES.trailingActivationPct&&
         pct<=mfe-EXIT_V2_RULES.trailingGivebackPct)reason="TRAILING";
 else if(ageMs>=EXIT_V2_RULES.timeStopMs&&pct<EXIT_V2_RULES.timeStopMinNetPct)
   reason="TIME_STOP";
 const spot=(vSol/1e9)/(vTokens/1e6),averageGross=grossOut/entryTokens;
 const impactPct=Number.isFinite(spot)&&spot>0?
   Math.max(0,100*(1-averageGross/spot)):null;
 return {status:"VALID_SHADOW_MARK",exit_reason:reason,
   modeled_pnl_sol:netPnl,net_pct:pct,mfe_pct:mfe,mae_pct:mae,
   gross_out_sol:grossOut,exit_fee_sol:exitFee,net_out_sol:netOut,
   gross_pnl_sol:grossOut-stake,exit_impact_pct:impactPct,
   exit_average_net_price_sol:netOut/entryTokens,age_ms:ageMs,
   observed_ts:new Date(receivedTsMs).toISOString(),
   mark_gap_ms:receivedTsMs-(last===null?entryTs:last),
   first_observation_delay_ms:last===null?ageMs:null,
   tick_signature:tickSignature||null,
   time_stop_late_ms:reason==="TIME_STOP"?
     Math.max(0,ageMs-EXIT_V2_RULES.timeStopMs):null,
   v_sol_raw:vSol,
   v_tokens_raw:vTokens,reserve_source:evidence.reserveSource,
   execution_proven:false};
}
export function applyExitV2(position,mark){
 if(position?.status!=="OPEN"||mark?.status!=="VALID_SHADOW_MARK")return false;
 if(!Number.isFinite(mark.mark_gap_ms)||mark.mark_gap_ms<0)return false;
 position.max_favorable_excursion_pct=mark.mfe_pct;
 position.max_adverse_excursion_pct=mark.mae_pct;
 position.last_mark_ts=mark.observed_ts;
 position.last_mark_net_pnl_pct=mark.net_pct;
 position.metadata=position.metadata&&typeof position.metadata==="object"?position.metadata:{};
 const prior=position.metadata.exit_v2_experimental||{};
 const previousSignatures=Array.isArray(prior.recent_tick_signatures)?
   prior.recent_tick_signatures.filter(x=>typeof x==="string").slice(-31):[];
 const tickHistory=mark.tick_signature?
   [...previousSignatures.filter(x=>x!==mark.tick_signature),mark.tick_signature]:
   previousSignatures;
 position.metadata.exit_v2_experimental={
  rules_version:EXIT_V2_RULE_VERSION,
  sampled_marks:Number(prior.sampled_marks||0)+1,
  first_mark_at:prior.first_mark_at||mark.observed_ts,
  first_observation_delay_ms:prior.first_observation_delay_ms??
    mark.first_observation_delay_ms??null,
  max_observed_gap_ms:Math.max(Number(prior.max_observed_gap_ms||0),
    mark.mark_gap_ms),
  last_observed_gap_ms:mark.mark_gap_ms,
  recent_tick_signatures:tickHistory,
  last_time_stop_late_ms:mark.time_stop_late_ms,
  last_reserve_source:mark.reserve_source,
  observation:"SPARSE_PUMPDEV_TRADES_NO_EXECUTION_OR_CONTINUOUS_FILL",
  time_stop_trigger_requires_observed_tick:true,
  cost_status:"PARTIAL_CURVE_ONLY",
  gaps_can_hide_unobserved_triggers:true
 };
 if(!mark.exit_reason)return true;
 position.status="CLOSED";position.exit_reason=mark.exit_reason;
 position.exit_gross_proceeds_sol=mark.gross_out_sol;
 position.exit_protocol_fee_sol=mark.exit_fee_sol;
 position.exit_price_impact_pct=mark.exit_impact_pct;
 position.exit_simulated_price_sol=mark.exit_average_net_price_sol;
 position.exit_ts=mark.observed_ts;position.gross_pnl_sol=mark.gross_pnl_sol;
 position.net_pnl_sol=mark.modeled_pnl_sol;position.hold_ms=Math.round(mark.age_ms);
 position.exit_rule_version=EXIT_V2_RULE_VERSION;
 // Preserve V1 snapshot schema: economic audit and delayed exit replay consume it.
 position.metadata.exit_reserve_snapshot_v1={
  observed_ts:mark.observed_ts,v_sol_raw:mark.v_sol_raw,
  v_tokens_raw:mark.v_tokens_raw,token_decimals_assumed:6,
  source:"pumpdev_bonding_curve_trade_event",
  execution_status:"SHADOW_OBSERVED_RESERVES"
 };
 position.metadata.exit_simulated_not_executed=true;
 return true;
}
