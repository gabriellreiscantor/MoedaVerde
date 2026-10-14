// Read-only calculation of a Token-2022 ATA size from the actual mint
// account TLV header. Conservative: unknown extensions remain UNSIZED.
// The ATA program initializes ImmutableOwner automatically, so a bare
// Token-2022 ATA needs 170 bytes, NOT the legacy 165 bytes.
export const TOKEN2022_ACCOUNT_SIZE_AUDIT_VERSION="TOKEN2022_ATA_SIZE_V1";
const reject=(reason)=>({status:"TOKEN2022_ACCOUNT_SIZE_UNKNOWN",
 reason,account_size_bytes:null,required_account_extension_tags:[],
 verified:false});
const read16=(data,pos)=>data[pos]+data[pos+1]*256;
// SPL Token 2022 extension discriminators (from @solana/spl-token v0.4.13):
// TransferFeeConfig(1)->TransferFeeAmount(2, 8 bytes)
// NonTransferable(9)->NonTransferableAccount(13, 0 bytes)
// TransferHook(14)->TransferHookAccount(15, 1 byte)
// ConfidentialTransferMint(4)->ConfidentialTransferAccount(5, 295 bytes).
// All other recognized mint-only extensions in neutralMintTypes require
// no new holder-account extension. Fail closed on unknown/new extension.
const requiredAccountByMint=new Map([
 [1,{type:2,bytes:8}], [4,{type:5,bytes:295}],
 [9,{type:13,bytes:0}], [14,{type:15,bytes:1}]
]);
const neutralMintTypes=new Set([3,6,10,12,18,19,20,21,22,23,25]);
export function deriveToken2022AtaSizeFromMintBytes(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<82||bytes.length>10000)
  return reject("TOKEN2022_MINT_BYTES_INVALID");
 let extensions=[];
 if(bytes.length===82)extensions=[];
 else{
  // Mint base = 82 bytes, padded through 165; AccountType byte at 165.
  if(bytes.length<166||bytes[165]!==1)
   return reject("TOKEN2022_MINT_ACCOUNT_TYPE_UNVERIFIED");
  if(bytes.slice(82,165).some(x=>x!==0))
   return reject("TOKEN2022_MINT_PADDING_UNVERIFIED");
  let offset=166;
  const seen=new Set();
  while(offset<bytes.length){
   if(bytes.slice(offset).every(v=>v===0))break;
   if(offset+4>bytes.length)return reject("TOKEN2022_TLV_TRUNCATED");
   const type=read16(bytes,offset),size=read16(bytes,offset+2);
   offset+=4;
   if(type===0||seen.has(type)||offset+size>bytes.length)
    return reject("TOKEN2022_TLV_MALFORMED");
   seen.add(type);
   extensions.push(type);
   offset+=size;
   if(extensions.length>30)return reject("TOKEN2022_TOO_MANY_MINT_EXTENSIONS");
  }
 }
 const out=[{type:7,bytes:0}]; // ImmutableOwner, always.
 for(const type of extensions){
  if(requiredAccountByMint.has(type))out.push(requiredAccountByMint.get(type));
  else if(!neutralMintTypes.has(type))
   return reject("TOKEN2022_UNSUPPORTED_MINT_EXTENSION_"+type);
 }
 const distinct=[...new Map(out.map(x=>[x.type,x])).values()];
 // SPL token account base 165 + AccountType 1 + TLV records 4-byte
 // header per required extension. No estimate from a mint's byte length.
 const size=165+1+distinct.reduce((s,x)=>s+4+x.bytes,0);
 if(size<170||size>2000)return reject("TOKEN2022_ACCOUNT_SIZE_OUT_OF_BOUNDS");
 return {status:"TOKEN2022_ACCOUNT_SIZE_DERIVED",verified:true,
  account_size_bytes:size,required_account_extension_tags:distinct.map(x=>x.type),
  mint_extension_count:extensions.length,
  rent_actual_paid:false,executable:false};
}