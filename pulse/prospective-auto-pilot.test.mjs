import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../supabase/functions/pulse-prospective-auto/index.ts",import.meta.url),"utf8");
const model=readFileSync(new URL("../supabase/functions/pulse-prospective-auto/prospective-tape.mjs",import.meta.url),"utf8");
const manual=readFileSync(new URL("../supabase/functions/pulse-prospective-tape/index.ts",import.meta.url),"utf8");
const sql=readFileSync(new URL("../supabase/migrations/202610110345_pulse_prospective_auto_pilot.sql",import.meta.url),"utf8");
const cron=readFileSync(new URL("../supabase/migrations/202610110425_schedule_pulse_prospective_auto_pilot.sql",import.meta.url),"utf8");
test("separate cron endpoint requires 256-bit Vault secret rather than weakening manual JWT function",()=>{
 assert.match(src,/x-pulse-auto-token/);
 assert.match(src,/\^\[0-9a-f\]\{64\}\$/);
 assert.match(src,/crypto\.subtle\.digest\("SHA-256"/);
 assert.match(src,/pulse_auto_scheduler_auth\?select=sha256_hex/);
 assert.match(src,/CRON_TOKEN_INVALID/);
 assert.match(src,/PULSE_AUTO_RESEARCH/);
 assert.match(src,/pulse_auto_acquire_pilot/);
 assert.match(src,/pulse_auto_finish_pilot/);
 assert.match(manual,/fetch\(url\+"\/auth\/v1\/user"/);
 assert.doesNotMatch(manual,/x-pulse-auto-token/);
});
test("auto collector has exactly the bounded v2 observational behavior and persists durable evidence",()=>{
 assert.match(src,/PROSPECTIVE_WINDOW_MS/);
 assert.match(src,/eligibleProspectiveSignal/);
 assert.match(src,/persistCapturedEvents\(/);
 assert.match(src,/PROSPECTIVE_EVENTS_NOT_DURABLE/);
 assert.match(src,/AUTOMATED_FIVE_WINDOW_PILOT/);
 assert.match(src,/real_orders:false/);
 assert.match(src,/automatic_promotion:false/);
 assert.match(model,/FAIR_ONE_SIGNAL_PER_WALLET_SPARSE_EVIDENCE_V2/);
 assert.doesNotMatch(src,/signTransaction|sendTransaction|pulse_shadow_trades|pulse_wallets\?on_conflict/);
});
test("SQL pilot is capped and authenticated with RLS, privileged leases and Vault token",()=>{
 assert.match(sql,/max_attempts integer not null default 5 check\(max_attempts between 1 and 5\)/);
 assert.match(sql,/alter table public\.pulse_auto_research_pilot enable row level security/);
 assert.match(sql,/alter table public\.pulse_auto_scheduler_auth enable row level security/);
 assert.match(sql,/revoke all on public\.pulse_auto_scheduler_auth from anon,authenticated/);
 assert.match(sql,/vault\.create_secret\(/);
 assert.match(sql,/extensions\.digest\(token,'sha256'\)/);
 assert.match(sql,/limit 1 for update skip locked/);
 assert.match(sql,/grant execute on function public\.pulse_auto_acquire_pilot\(\) to service_role/);
 assert.match(sql,/grant execute on function public\.pulse_auto_finish_pilot\(uuid,uuid,boolean,text\) to service_role/);
 assert.match(sql,/PULSE_AUTO_PILOT_REQUIRES_EXACTLY_ONE_QUALIFYING_ACCOUNT/);
 assert.doesNotMatch(sql,/trade_execution_enabled\s*=\s*true|autoEnrollQualified/);
});

test("scheduler is bounded to opted-in pilot owners and Vault secret cannot leak in source",()=>{
 assert.match(cron,/pulse-prospective-five-window-pilot/);
 assert.match(cron,/0 \*\/2 \* \* \*/);
 assert.match(cron,/enabled=true and attempts_started<max_attempts/);
 assert.match(cron,/lease_until is null or lease_until<now\(\)/);
 assert.match(cron,/net\.http_post\(/);
 assert.match(cron,/moedaverde_pulse_auto_cron_secret/);
 assert.match(cron,/timeout_milliseconds:=115000/);
 assert.match(cron,/pulse-prospective-auto/);
 assert.doesNotMatch(cron,/sb_secret_[A-Za-z0-9]+/);
});
