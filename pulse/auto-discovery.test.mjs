import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const edge=readFileSync(new URL("../supabase/functions/pulse-scan-auto/index.ts",import.meta.url),"utf8");
const manual=readFileSync(new URL("../supabase/functions/pulse-scan-wallets/index.ts",import.meta.url),"utf8");
const sql=readFileSync(new URL("../supabase/migrations/202610110635_pulse_auto_discovery_pilot.sql",import.meta.url),"utf8");
const cron=readFileSync(new URL("../supabase/migrations/202610110640_schedule_pulse_discovery_pilot.sql",import.meta.url),"utf8");
const html=readFileSync(new URL("./index.html",import.meta.url),"utf8");
const js=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");

test("auto endpoint has authenticated Vault-hash gate before taking server-only lease",()=>{
 assert.match(edge,/x-pulse-auto-token/);
 assert.match(edge,/crypto\.subtle\.digest\("SHA-256"/);
 assert.match(edge,/CRON_TOKEN_INVALID/);
 assert.ok(edge.indexOf('CRON_TOKEN_INVALID')<edge.indexOf("pulse_discovery_acquire_pilot"));
 assert.match(edge,/mode!=="PULSE_AUTO_DISCOVERY"/);
 assert.match(edge,/run_lease_id:leaseId/);
 assert.match(edge,/pulse_discovery_finish_pilot/);
 assert.doesNotMatch(edge,/decodeUserId/);
});
test("auto scanner limits window and never promotes wallets or transacts",()=>{
 assert.match(edge,/const durationMs=30000;/);
 assert.match(edge,/captureActive=false;/);
 assert.match(edge,/if\(!captureActive\)return;/);
 assert.match(edge,/const autoEnrolled = 0;/);
 assert.doesNotMatch(edge,/autoEnrollQualified/);
 assert.doesNotMatch(edge,/from\("pulse_wallets"\)|rest\/v1\/pulse_wallets/);
 assert.doesNotMatch(edge,/sendTransaction|signTransaction|privateKey/);
 assert.match(edge,/insertCandidates\(userId, scan.id, ranked\)/);
 assert.match(edge,/automatic_discovery:true/);
 assert.match(manual,/autoEnrollQualified/); // Separate manual flow preserved.
});
test("RLS owns scans, grants only service role leases, cap and TTL enforced",()=>{
 assert.match(sql,/max_attempts between 1 and 28/);
 assert.match(sql,/expires_at>now\(\)/);
 assert.match(sql,/interval '5 hours'/);
 assert.match(sql,/for update skip locked/);
 assert.match(sql,/enable row level security/);
 assert.match(sql,/user_id=\(select auth.uid\(\)\)/);
 assert.match(sql,/grant execute on function public.pulse_discovery_acquire_pilot\(\) to service_role/);
 assert.match(sql,/from public,anon,authenticated/);
 assert.match(sql,/DISCOVERY_REQUIRES_EXACTLY_ONE_EXISTING_PULSE_PILOT_OWNER/);
});
test("scheduler dispatches no more than every six hours, only when due",()=>{
 assert.match(cron,/15 \*\/6 \* \* \*/);
 assert.match(cron,/pulse-scan-auto/);
 assert.match(cron,/pulse-discovery-seven-day-pilot/);
 assert.match(cron,/PULSE_AUTO_DISCOVERY/);
 assert.match(cron,/expires_at>now\(\)/);
 assert.match(cron,/last_attempt_at<now\(\)-interval '5 hours'/);
 assert.match(cron,/moedaverde_pulse_auto_cron_secret/);
});
test("mobile and laboratory expose actual read-only discovery status",()=>{
 for(const id of ["opDiscoveryProgress","opDiscoveryState","opDiscoveryLabState"])
  assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(js,/\.from\("pulse_auto_discovery_pilot"\)/);
 assert.match(js,/attempts_started/);
 assert.match(js,/windows_verified/);
});
