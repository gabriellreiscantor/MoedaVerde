// Read-only mint provenance. This never approves transfers or swaps.
export const SPL_TOKEN_PROGRAM="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM="TokenzQdBNbLqP5VEhdkAS6EPJQK3JLqTJ1Lv9wf5d7";
export function parseMintAccount(account){
 const fail=reason=>({status:reason,decimals_verified:false,transfer_fee_verified:false});
 if(!account||typeof account!=="object")return fail("MINT_ACCOUNT_UNAVAILABLE");
 const owner=account.owner;
 if(owner!==SPL_TOKEN_PROGRAM&&owner!==TOKEN_2022_PROGRAM)return fail("MINT_PROGRAM_UNSUPPORTED");
 const parsed=account.data?.parsed;
 const info=parsed?.info;
 if(parsed?.type!=="mint"||!info||!Number.isSafeInteger(info.decimals)||
    info.decimals<0||info.decimals>18)return fail("MINT_DECIMALS_UNVERIFIED");
 const extensions=Array.isArray(info.extensions)?info.extensions:[];
 const token2022=owner===TOKEN_2022_PROGRAM;
 const hasFeeExtension=extensions.some(e=>/transferFee/i.test(String(e?.extension??e?.type??"")));
 return {
  status:token2022?"TOKEN_2022_EXTENSIONS_REQUIRE_REVIEW":"LEGACY_MINT_VERIFIED",
  token_program:token2022?"TOKEN_2022":"SPL_TOKEN",decimals:info.decimals,
  decimals_verified:true,transfer_fee_verified:!token2022,
  transfer_fee_status:token2022?
   (hasFeeExtension?"TOKEN_2022_TRANSFER_FEE_EXTENSION_PRESENT":"TOKEN_2022_FEE_STATUS_UNVERIFIED"):
   "LEGACY_SPL_NO_TRANSFER_FEE_EXTENSION",
  token_account_rent_size_bytes:token2022?null:165
 };
}
export function displayRawToken(raw,decimals){
 if(!/^[0-9]+$/.test(String(raw))||!Number.isSafeInteger(decimals)||
    decimals<0||decimals>18)return null;
 const amount=BigInt(raw),base=10n**BigInt(decimals);
 return decimals===0?String(amount):String(amount/base)+"."+
   String(amount%base).padStart(decimals,"0");
}
