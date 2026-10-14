import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {deriveToken2022AtaSizeFromMintBytes}
 from "../supabase/functions/pulse-independent-quote/v2-token2022-rent.mjs";
import {summarizeAtaAccountState,TOKEN_2022_PROGRAM,LEGACY_TOKEN_PROGRAM}
 from "../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs";
const mintWith=(extensionTags=[])=>{
 const header=new Uint8Array(166);
 header[165]=1; // Token-2022 Mint account type
 return Uint8Array.from([...header,...extensionTags.flatMap(tag=>[tag,0,1,0,9])]);
};
test("Token-2022 ATA always reserves ImmutableOwner space, never legacy 165",()=>{
 const a=deriveToken2022AtaSizeFromMintBytes(new Uint8Array(82));
 assert.equal(a.status,"TOKEN2022_ACCOUNT_SIZE_DERIVED");
 assert.equal(a.account_size_bytes,170);
 assert.deepEqual(a.required_account_extension_tags,[7]);
 assert.equal(a.executable,false);
 const b=deriveToken2022AtaSizeFromMintBytes(mintWith());
 assert.equal(b.account_size_bytes,170);
});
test("mint fee config adds TransferFeeAmount account extension, no invented paid fee",()=>{
 const x=deriveToken2022AtaSizeFromMintBytes(mintWith([1]));
 assert.equal(x.account_size_bytes,182); // 170 + TLV(4) + withheld(8)
 assert.deepEqual(x.required_account_extension_tags,[7,2]);
 assert.equal(x.rent_actual_paid,false);
 const combined=deriveToken2022AtaSizeFromMintBytes(mintWith([1,14,9]));
 assert.equal(combined.account_size_bytes,191); // 170 +12 +5 +4
});
test("unknown/malformed mint extensions do NOT assert ATA account rent",()=>{
 for(const raw of [
  mintWith([26]),mintWith([250]),mintWith([1,1]),
  Uint8Array.from([1,2,3]),new Uint8Array(90),
  (()=>{const x=mintWith([1]);x[165]=2;return x})(),
  (()=>{const x=mintWith([1]);x[166]=1;x[168]=255;return x})()
 ]){
  const x=deriveToken2022AtaSizeFromMintBytes(raw);
  assert.equal(x.status,"TOKEN2022_ACCOUNT_SIZE_UNKNOWN");
  assert.equal(x.account_size_bytes,null);
 }
});
test("verified RPC reserve by per-ATA index, no double counting, no realized loss",()=>{
 const opts={
  topLevelAtaCalls:2,
  verifiedDestinations:[{tokenProgram:LEGACY_TOKEN_PROGRAM},{tokenProgram:TOKEN_2022_PROGRAM}],
  accounts:[null,null],
  legacyRentLamports:1488440,
  token2022RentByIndex:[null,1523240],
  token2022SizeByIndex:[null,170]
 };
 const x=summarizeAtaAccountState(opts);
 assert.equal(x.status,"ATA_PRESTATE_AND_CONDITIONAL_RENT_OBSERVED");
 assert.equal(x.token2022_conditional_rent_lamports,"1523240");
 assert.equal(x.total_conditional_ata_reserve_lamports,"3011680");
 assert.deepEqual(x.token2022_account_size_bytes_verified,[170]);
 assert.equal(x.reserve_coverage,"ALL_VERIFIED_MISSING_ATAS");
 assert.equal(x.rent_actual_paid,false);
 assert.equal(x.costsComplete,false);
 assert.equal(x.executable,false);
 const partial=summarizeAtaAccountState({...opts,token2022RentByIndex:[]});
 assert.equal(partial.status,"ATA_RENT_PARTIALLY_UNKNOWN");
 assert.equal(partial.total_conditional_ata_reserve_lamports,null);
});
test("Edge independently reads Token-2022 mint account and rent, but no broadcasts",()=>{
 const fn=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const text=fn.slice(fn.indexOf(" if(txV2Research){"),fn.indexOf(" const admission="));
 assert.match(text,/deriveToken2022AtaSizeFromMintBytes/);
 assert.match(text,/info\.owner!==TOKEN_2022_PROGRAM/);
 assert.match(text,/getMinimumBalanceForRentExemption/);
 assert.match(text,/token2022RentByIndex,token2022SizeByIndex/);
 assert.match(text,/ata_account_audit:ataAccountAudit/);
 assert.doesNotMatch(text,/sendRawTransaction\s*\(|sendTransaction\s*\(|\.sign\s*\(/);
});
