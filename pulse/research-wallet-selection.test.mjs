import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
const sql=readFileSync(new URL("../supabase/migrations/20261014004530_pulse_research_wallets_owner_isolated_solana.sql",import.meta.url),"utf8");

test("authenticated Pulse loads saved research wallets and preselects the account default",()=>{
 assert.match(html,/id="jupiterV2ResearchWalletSelect"/);
 assert.match(html,/id="jupiterV2ResearchWalletStatus"/);
 assert.match(html,/id="jupiterV2TxTaker"/);
 assert.match(js,/sb\.from\("pulse_research_wallets"\)/);
 assert.match(js,/\.select\("address,label,network,is_default"\)/);
 assert.match(js,/const preferred=rows\.find\(w=>w\.is_default===true\)\|\|rows\[0\]/);
 assert.match(js,/if\(!current&&preferred\)input\.value=preferred\.address/);
 assert.match(js,/renderSavedResearchWallets\(\)/);
 assert.match(js,/await loadResearchWallets\(\)/);
});
test("stored wallet is not a monitored big player and never an execution authorization",()=>{
 assert.doesNotMatch(js,/pulse_wallets"\)\.insert\([\s\S]{0,80}researchWallets/);
 assert.match(js,/research_taker:publicTaker,research_only:true/);
 assert.match(js,/state\.session\?\.user\?\.id/);
 assert.match(js,/if\(state\.session\?\.user\?\.id!==userId\)return/);
 assert.doesNotMatch(js,/DWuzpB73BRcaLsm9oTF3NfTWgiuMFfXXjtbGK9BXKskb/);
 assert.doesNotMatch(html,/DWuzpB73BRcaLsm9oTF3NfTWgiuMFfXXjtbGK9BXKskb/);
});
test("RLS isolates every saved public address to auth.uid",()=>{
 assert.match(sql,/enable row level security/);
 for(const op of ["select","insert","update","delete"]){
  assert.match(sql,new RegExp("pulse_research_wallets_"+op+"_own"));
 }
 assert.match(sql,/\(select auth\.uid\(\)\)\s*=\s*user_id/);
 assert.match(sql,/references auth\.users\(id\) on delete cascade/);
 assert.match(sql,/one_default_per_user/);
 assert.doesNotMatch(sql,/service_role|private_key|secret_key/i);
});
