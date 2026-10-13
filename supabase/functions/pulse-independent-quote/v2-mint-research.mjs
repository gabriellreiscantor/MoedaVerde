// Read-only mint provenance. This never approves transfers or swaps.
export const SPL_TOKEN_PROGRAM="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM="TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export function parseMintAccount(account){
 const fail=reason=>({status:reason,decimals_verified:false,transfer_fee_verified:false});
 if(!account||typeof account!=="object")return fail("MINT_ACCOUNT_UNAVAILABLE");
 const owner=account.owner;
 if(owner!==SPL_TOKEN_PROGRAM&&owner!==TOKEN_2022_PROGRAM)return fail("MINT_PROGRAM_UNSUPPORTED");
 const parsed=account.data?.parsed;
 const info=parsed?.info;
 if(parsed?.type!=="mint"||!info||!Number.isSafeInteger(info.decimals)||
    info.decimals<0||info.decimals>18)return fail("MINT_DECIMALS_UNVERIFIED");
 // getAccountInfo(jsonParsed) exposes Token-2022 extensions as objects
 // with an "extension" field. Treat OMITTED lists as unverified, not empty.
 const listObserved=Array.isArray(info.extensions);
 const extensions=listObserved?info.extensions:[];
 const token2022=owner===TOKEN_2022_PROGRAM;
 const extensionNames=extensions.map(e=>typeof e==="string"?e:
  typeof e?.extension==="string"?e.extension:
  typeof e?.type==="string"?e.type:null);
 const typesReliable=extensionNames.every(x=>typeof x==="string"&&x.length>0);
 const feeIndex=extensionNames.findIndex(name=>/transferFeeConfig/i.test(String(name)));
 const hasFeeExtension=feeIndex>=0;
 const inspected=token2022&&listObserved&&typesReliable;
 const noFeeExtension=inspected&&!hasFeeExtension;
 const status=token2022?
  (!inspected?"TOKEN_2022_EXTENSION_LIST_UNVERIFIED":
   hasFeeExtension?"TOKEN_2022_TRANSFER_FEE_CONFIG_PRESENT":"TOKEN_2022_NO_TRANSFER_FEE_EXTENSION"):
  "LEGACY_MINT_VERIFIED";
 return {
  status,
  token_program:token2022?"TOKEN_2022":"SPL_TOKEN",decimals:info.decimals,
  decimals_verified:true,
  // Presence of a TransferFeeConfig requires epoch-aware fee evaluation.
  // A complete mint extension list without it proves that the mint does
  // not levy the Token-2022 transfer fee extension at this observed slot.
  transfer_fee_verified:!token2022||noFeeExtension,
  transfer_fee_status:token2022?
   (!inspected?"TOKEN_2022_EXTENSION_LIST_UNVERIFIED":
    hasFeeExtension?"TOKEN_2022_TRANSFER_FEE_CONFIG_PRESENT_REQUIRES_EPOCH_CHECK":
    "TOKEN_2022_NO_TRANSFER_FEE_CONFIG_VERIFIED"):
    "LEGACY_SPL_NO_TRANSFER_FEE_EXTENSION",
  extension_list_verified:!token2022||inspected,
  observed_extension_names:inspected?extensionNames:[],
  transfer_fee_config_present:hasFeeExtension&&inspected,
  // Do not guess transaction-level transfer count, active fee schedule,
  // rent, or re-subtract route-embedded fees.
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
