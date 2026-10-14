// Read-only classification of fee-relevant instructions in an unsigned v0 swap.
// Only return aggregate classifications, never message bytes or wallet keys.
export const COMPUTE_BUDGET_ID="ComputeBudget111111111111111111111111111111";
export const ATA_PROGRAM_ID="ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const blocked=reason=>({status:"BLOCKED",reason,costsComplete:false,executable:false,approvedForTrading:false});
const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
const amount=x=>typeof x==="string"&&/^(0|[1-9][0-9]*)$/.test(x)?BigInt(x):
 nonnegative(x)?BigInt(x):null;
export function auditUnsignedV0Message({instructions,requiredSignatures,feeLamports,usedCu}={}){
 if(!Array.isArray(instructions)||instructions.length>64||
  !nonnegative(requiredSignatures)||requiredSignatures<1||requiredSignatures>24||
  instructions.some(i=>!i||(i.programId!==null&&typeof i.programId!=="string")||
   !(i.data instanceof Uint8Array)||i.data.length>256))
  return blocked("INVALID_MESSAGE_SHAPE");
 let limit=null,price=null,limitCount=0,priceCount=0,malformed=false,ataCount=0,unknown=0;
 for(const i of instructions){
  if(i.programId===ATA_PROGRAM_ID)ataCount++;
  if(i.programId===null)unknown++;
  if(i.programId!==COMPUTE_BUDGET_ID)continue;
  if(i.data[0]===2){
   limitCount++;
   if(i.data.length!==5)malformed=true;
   else limit=new DataView(i.data.buffer,i.data.byteOffset,i.data.byteLength).getUint32(1,true);
  }
  if(i.data[0]===3){
   priceCount++;
   if(i.data.length!==9)malformed=true;
   else price=new DataView(i.data.buffer,i.data.byteOffset,i.data.byteLength).getBigUint64(1,true);
  }
 }
 if(malformed||limitCount>1||priceCount>1||limit!==null&&(limit<1||limit>1400000))
  return blocked("INVALID_COMPUTE_BUDGET");
 const fee=amount(feeLamports),base=BigInt(requiredSignatures)*5000n;
 const priority=limit!==null&&price!==null?(BigInt(limit)*price+999999n)/1000000n:null;
 const reconstructed=priority!==null?base+priority:null;
 const reconciled=fee!==null&&reconstructed!==null&&fee===reconstructed;
 const used=nonnegative(usedCu)&&usedCu<=1400000?usedCu:null;
 return {status:reconciled?"FEE_RECONCILED":"FEE_DECOMPOSITION_PARTIAL",
  rpc_estimated_total_lamports:fee===null?null:String(fee),
  signature_base_hypothesis_lamports:String(base),
  rpc_minus_base_lamports:fee!==null&&fee>=base?String(fee-base):null,
  requested_compute_unit_limit:limit,
  requested_micro_lamports_per_cu:price===null?null:String(price),
  calculated_priority_lamports:priority===null?null:String(priority),
  calculated_total_lamports:reconstructed===null?null:String(reconstructed),
  used_compute_units:used,
  fee_reconciled:reconciled,
  ata_program_top_level_calls:ataCount,
  unresolved_lookup_program_ids:unknown,
  account_creation_and_rent:"UNKNOWN_INNER_INSTRUCTIONS_UNCHECKED",
  tip_inclusion_and_fill:"UNKNOWN_NOT_BROADCAST",
  note:"RPC fee estimates an unsigned message, not paid cost. Priority uses CU LIMIT, not CU consumed; visible ATA calls do not prove rent.",
  costsComplete:false,executable:false,approvedForTrading:false,
  trade_executed:false};
}