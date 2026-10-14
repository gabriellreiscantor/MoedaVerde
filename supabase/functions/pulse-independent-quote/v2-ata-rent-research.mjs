// Read-only Solana ATA/rent research. Inputs are RPC snapshots of
// derived, checked ATA addresses; outputs never disclose those addresses.
// Rent is a potentially RECOVERABLE balance reserve, not a swap fee.
// Share the official token program identities with mint provenance; never
// maintain two independent copies of these security-critical program IDs.
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM} from "./v2-mint-research.mjs";
export const LEGACY_TOKEN_PROGRAM=SPL_TOKEN_PROGRAM;
export {TOKEN_2022_PROGRAM};
export const ATA_PROGRAM="ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const validMoney=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000000;
const unavailable=reason=>({status:"ATA_ACCOUNT_STATE_UNAVAILABLE",reason,
 existing:0,missing:0,legacy_conditional_rent_lamports:null,
 rent_actual_paid:false,fillVerified:false,costsComplete:false,
 executable:false,approvedForTrading:false});
export function summarizeAtaAccountState({
 topLevelAtaCalls=0,verifiedDestinations=[],unresolvedCalls=0,
 accounts=null,legacyRentLamports=null
}={}){
 if(!Number.isInteger(topLevelAtaCalls)||topLevelAtaCalls<0||topLevelAtaCalls>16||
  !Number.isInteger(unresolvedCalls)||unresolvedCalls<0||
  unresolvedCalls>topLevelAtaCalls||
  !Array.isArray(verifiedDestinations)||verifiedDestinations.length>16||
  verifiedDestinations.length+unresolvedCalls>topLevelAtaCalls||
  verifiedDestinations.some(d=>!d||
   ![LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM].includes(d.tokenProgram)))
  return unavailable("UNTRUSTED_ATA_INSTRUCTION_SET");
 if(!Array.isArray(accounts)||accounts.length!==verifiedDestinations.length)
  return {...unavailable("RPC_ACCOUNT_STATES_NOT_AVAILABLE"),
   top_level_ata_calls:topLevelAtaCalls,
   verified_ata_destinations:verifiedDestinations.length,
   unresolved_ata_calls:unresolvedCalls};
 let existing=0,missing=0,missingLegacy=0,missing2022=0,unexpectedOwner=0;
 for(let i=0;i<accounts.length;i++){
  const acc=accounts[i],expected=verifiedDestinations[i].tokenProgram;
  if(acc===null){
   missing++;
   if(expected===LEGACY_TOKEN_PROGRAM)missingLegacy++;
   else missing2022++;
  }else if(acc&&acc.owner===expected&&validMoney(acc.lamports)){
   existing++;
  }else unexpectedOwner++;
 }
 const rent=validMoney(legacyRentLamports)?BigInt(legacyRentLamports):null;
 // Sums only previously absent, legacy 165-byte ATA reserve when RPC
 // returned a rent requirement. Not a spent fee, not a guaranteed need.
 const estimate=rent!==null?String(BigInt(missingLegacy)*rent):null;
 return {
  status:unexpectedOwner>0?"ATA_UNEXPECTED_OWNER_REVIEW":
   unresolvedCalls>0||missing2022>0||missingLegacy>0&&rent===null?
    "ATA_RENT_PARTIALLY_UNKNOWN":"ATA_PRESTATE_OBSERVED_ONLY",
  top_level_ata_calls:topLevelAtaCalls,
  verified_ata_destinations:verifiedDestinations.length,
  unresolved_ata_calls:unresolvedCalls,
  already_existing_token_accounts:existing,
  missing_token_accounts_at_rpc_snapshot:missing,
  missing_legacy_spl_accounts:missingLegacy,
  missing_token2022_accounts:missing2022,
  unexpected_owner_accounts:unexpectedOwner,
  legacy_165_byte_rent_per_account_lamports:rent===null?null:String(rent),
  legacy_conditional_rent_lamports:estimate,
  rent_actual_paid:false,
  rent_recoverability:"CONDITIONAL_POTENTIALLY_RECOVERABLE_NOT_SWAP_FEE",
  notes:"Snapshot RPC, not proof of instruction execution. Token-2022 account size and rent may vary with extensions. Missing accounts can require a recoverable SOL reserve; no fee is subtracted twice.",
  fillVerified:false,costsComplete:false,executable:false,
  approvedForTrading:false,trade_executed:false
 };
}