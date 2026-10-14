// Sanitary payer classification for Associated Token Account creation.
// Classifies top-level funding responsibility in an UNSIGNED Jupiter v0
// preview; does not prove that SOL was or will be debited.
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from "./v2-mint-research.mjs";
const ROLES=new Set(["RESEARCH_TAKER","OTHER_REQUIRED_SIGNER","OTHER_ACCOUNT_UNVERIFIED"]);
const bad=reason=>({status:"ATA_PAYER_AUDIT_UNVERIFIED",reason,
 research_taker_reserve_lamports:null,unknown_payer_reserve_lamports:null,
 approvedForTrading:false,costsComplete:false,executable:false,
 trade_executed:false});
const valid=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000000;
export function auditAtaPayerResearch({
 destinations=[],accounts=null,legacyRentLamports=null,
 token2022RentByIndex=[],unresolvedCalls=0
}={}){
 if(!Array.isArray(destinations)||destinations.length>16||
  !Array.isArray(accounts)||accounts.length!==destinations.length||
  !Array.isArray(token2022RentByIndex)||token2022RentByIndex.length>16||
  !Number.isInteger(unresolvedCalls)||unresolvedCalls<0||unresolvedCalls>16||
  destinations.some(x=>!x||!ROLES.has(x.payerRole)||
   ![SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM].includes(x.tokenProgram)))
  return bad("ATA_PAYER_INPUT_UNVERIFIED");
 let researchMissing=0,otherMissing=0,unknownMissing=0;
 let researchTotal=0n,otherTotal=0n;
 let researchUnknownRent=0,otherUnknownRent=0,invalidState=0;
 for(let i=0;i<destinations.length;i++){
  const state=accounts[i],d=destinations[i];
  if(state!==null){
   if(!state||state.owner!==d.tokenProgram||!valid(state.lamports))
    invalidState++;
   continue;
  }
  const research=d.payerRole==="RESEARCH_TAKER";
  if(research)researchMissing++;
  else if(d.payerRole==="OTHER_REQUIRED_SIGNER")otherMissing++;
  else unknownMissing++;
  const rent=d.tokenProgram===SPL_TOKEN_PROGRAM?
   legacyRentLamports:token2022RentByIndex[i];
  if(!valid(rent)){
   if(research)researchUnknownRent++;
   else otherUnknownRent++;
  }else{
   if(research)researchTotal+=BigInt(rent);
   else otherTotal+=BigInt(rent);
  }
 }
 const complete=unresolvedCalls===0&&invalidState===0&&unknownMissing===0&&
  researchUnknownRent===0&&otherUnknownRent===0;
 return {status:complete?"ATA_PAYER_CONDITIONAL_REQUIREMENT_CLASSIFIED":
   "ATA_PAYER_AUDIT_PARTIAL",
  verified_ata_destinations:destinations.length,
  unresolved_ata_calls:unresolvedCalls,
  missing_atas_paid_by_research_taker_in_message:researchMissing,
  missing_atas_paid_by_other_required_signer:otherMissing,
  missing_atas_with_unverified_payer:unknownMissing,
  research_taker_reserve_lamports:researchUnknownRent===0?
   String(researchTotal):null,
  other_or_unverified_payer_reserve_lamports:otherUnknownRent===0?
   String(otherTotal):null,
  conditional_payer_attribution_complete:complete,
  paid_or_created:false,fillVerified:false,
  approvedForTrading:false,costsComplete:false,executable:false,
  trade_executed:false,
  note:"Payer is read from the ATA instruction meta of an unsigned research transaction. This identifies a potential SOL balance requirement, not funds actually spent or proof an external payer can sign."};
}
