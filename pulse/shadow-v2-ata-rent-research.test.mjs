import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {summarizeAtaAccountState,LEGACY_TOKEN_PROGRAM,TOKEN_2022_PROGRAM}
 from "../supabase/functions/pulse-independent-quote/v2-ata-rent-research.mjs";
import {SPL_TOKEN_PROGRAM,TOKEN_2022_PROGRAM as OFFICIAL_MINT_TOKEN_2022_PROGRAM}
 from "../supabase/functions/pulse-independent-quote/v2-mint-research.mjs";
const legacy={tokenProgram:LEGACY_TOKEN_PROGRAM};
const next={tokenProgram:TOKEN_2022_PROGRAM};
test("read-only prestate distinguishes existing from missing legacy ATA and refundable reserve",()=>{
 const r=summarizeAtaAccountState({
  topLevelAtaCalls:2,verifiedDestinations:[legacy,legacy],
  accounts:[{owner:LEGACY_TOKEN_PROGRAM,lamports:2039280},null],
  legacyRentLamports:2039280
 });
 assert.equal(r.status,"ATA_PRESTATE_OBSERVED_ONLY");
 assert.equal(r.already_existing_token_accounts,1);
 assert.equal(r.missing_token_accounts_at_rpc_snapshot,1);
 assert.equal(r.legacy_conditional_rent_lamports,"2039280");
 assert.equal(r.rent_actual_paid,false);
 assert.equal(r.costsComplete,false);
 assert.equal(r.executable,false);
 assert.equal(r.trade_executed,false);
 assert.equal(JSON.stringify(r).includes("DWuzpB73"),false);
});
test("Token-2022 missing-account rent is not guessed from legacy size",()=>{
 const r=summarizeAtaAccountState({topLevelAtaCalls:2,
  verifiedDestinations:[legacy,next],accounts:[null,null],
  legacyRentLamports:2039280});
 assert.equal(r.status,"ATA_RENT_PARTIALLY_UNKNOWN");
 assert.equal(r.missing_token2022_accounts,1);
 assert.equal(r.legacy_conditional_rent_lamports,"2039280");
 assert.equal(r.rent_actual_paid,false);
});
test("incomplete address lookups, missing RPC and wrong owner all fail conservative",()=>{
 const unresolved=summarizeAtaAccountState({topLevelAtaCalls:2,
  verifiedDestinations:[],unresolvedCalls:2,accounts:[]});
 assert.equal(unresolved.status,"ATA_RENT_PARTIALLY_UNKNOWN");
 assert.equal(unresolved.missing_token_accounts_at_rpc_snapshot,0);
 const offline=summarizeAtaAccountState({topLevelAtaCalls:1,
  verifiedDestinations:[legacy],accounts:null});
 assert.equal(offline.status,"ATA_ACCOUNT_STATE_UNAVAILABLE");
 const badOwner=summarizeAtaAccountState({topLevelAtaCalls:1,
  verifiedDestinations:[legacy],accounts:[{owner:"unrelated",lamports:1}]});
 assert.equal(badOwner.status,"ATA_UNEXPECTED_OWNER_REVIEW");
 const malformed=summarizeAtaAccountState({topLevelAtaCalls:1,
  verifiedDestinations:[legacy,legacy],accounts:[null,null]});
 assert.equal(malformed.status,"ATA_ACCOUNT_STATE_UNAVAILABLE");
});
test("real account RPC path checks PDA and looks up account state without broadcasting",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const region=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 assert.match(region,/PublicKey\.findProgramAddressSync/);
 assert.match(region,/getMultipleAccounts/);
 assert.match(region,/AddressLookupTableAccount\.deserialize/);
 assert.match(region,/owner!==programOwner/);
 assert.match(region,/lookup_resolution_status:lookupStatus/);
 assert.match(region,/unresolved_reason_counts:unresolvedReasons/);
 assert.doesNotMatch(region,/rpcCall\("getAddressLookupTable"/);
 assert.match(region,/getMultipleAccounts/);
 assert.match(region,/getMinimumBalanceForRentExemption/);
 assert.match(region,/ata_account_audit:ataAccountAudit/);
 assert.doesNotMatch(region,/sendRawTransaction\s*\(|sendTransaction\s*\(|signTransaction\s*\(|\.sign\s*\(/);
});

test("ALT resolution checks program ownership and index bounds and never claims zero as verified",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 assert.match(edge,/getMultipleAccounts",\[\s*tables\.map/);
 assert.match(edge,/account\.owner!==programOwner/);
 assert.match(edge,/idx>=addresses\.length/);
 assert.match(edge,/writable\.push\(addresses\[idx\]\)/);
 assert.match(edge,/readonly\.push\(addresses\[idx\]\)/);
 const ui=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
 assert.match(ui,/NÃO CONSULTADAS/);
 assert.match(ui,/ata\.lookup_resolution_status/);
});

test("unknown ATA token program classification remains aggregate-only and cannot expose keys",()=>{
 const edge=readFileSync(new URL("../supabase/functions/pulse-independent-quote/index.ts",import.meta.url),"utf8");
 const region=edge.slice(edge.indexOf(" if(txV2Research){"),edge.indexOf(" const admission="));
 assert.match(region,/ATA_TOKEN_PROGRAM_AT_NONSTANDARD_INDEX/);
 assert.match(region,/ATA_TOKEN_PROGRAM_NOT_IN_INSTRUCTION/);
 assert.match(region,/knownTokenPositions\.length===1/);
 assert.match(region,/unresolved_reason_counts:unresolvedReasons/);
 assert.doesNotMatch(region,/sendRawTransaction\s*\(|sendTransaction\s*\(|signTransaction\s*\(/);
});

test("ATA program IDs match official canonical Solana program identities and mint provenance",()=>{
 assert.equal(LEGACY_TOKEN_PROGRAM,"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
 assert.equal(TOKEN_2022_PROGRAM,"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
 assert.equal(LEGACY_TOKEN_PROGRAM,SPL_TOKEN_PROGRAM);
 assert.equal(TOKEN_2022_PROGRAM,OFFICIAL_MINT_TOKEN_2022_PROGRAM);
 const real2022={tokenProgram:TOKEN_2022_PROGRAM};
 const r=summarizeAtaAccountState({topLevelAtaCalls:1,
  verifiedDestinations:[real2022],accounts:[null]});
 assert.equal(r.status,"ATA_RENT_PARTIALLY_UNKNOWN");
 assert.equal(r.missing_token2022_accounts,1);
 assert.equal(r.missing_legacy_spl_accounts,0);
 assert.equal(r.legacy_conditional_rent_lamports,null);
 assert.equal(r.costsComplete,false);
 assert.equal(r.executable,false);
});
