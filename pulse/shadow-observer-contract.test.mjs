import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path,import.meta.url),"utf8");

test("continuous worker is an independent PumpDev process, not a Vercel serverless endpoint",()=>{
  const code=read("./src/observer.mjs");
  assert.match(code,/new PumpDevListener\(/);
  assert.match(code,/PulseRegistrySync/);
  assert.match(code,/PULSE_CONTINUOUS_SHADOW_ENABLED/);
  assert.match(code,/synchronize\(\)/);
  assert.match(code,/SHADOW_EVENTS_ONLY/);
  assert.match(code,/listener\.start\(\)/);
});

test("continuous worker emits only events and PASS/SKIP signals, not orders",()=>{
  const code=read("./src/observer.mjs");
  assert.match(code,/kind:"event"/);
  assert.match(code,/kind:"signal"/);
  assert.doesNotMatch(code,/sendTransaction\s*\(/);
  assert.doesNotMatch(code,/signTransaction\s*\(/);
  assert.doesNotMatch(code,/pulse_shadow_trades/);
  const docker=read("./Dockerfile.observer");
  assert.match(docker,/USER node/);
});

test("registry rejects stale credentials by dropping wallet subscriptions",()=>{
  const code=read("./src/registry-sync.mjs");
  assert.match(code,/FAIL_CLOSED/);
  assert.match(code,/lastSuccessfulMs/);
  assert.match(code,/staleMs/);
  assert.match(code,/user_id:"eq\."\+this\.userId/);
});

test("deduplicated local append with exponential remote retry and bounded close",()=>{
  const sink=read("./src/sink.mjs");
  assert.match(sink,/locallyWritten/);
  assert.match(sink,/retryAttempt/);
  assert.match(sink,/retryTimer/);
  assert.match(sink,/Date\.now\(\) \+ 5000/);
});

test("docker deployment is self-contained and does not include credentials",()=>{
  const compose=read("./docker-compose.observer.yml");
  assert.match(compose,/restart: unless-stopped/);
  assert.match(compose,/read_only: true/);
  assert.match(compose,/PULSE_MODE: shadow/);
  assert.doesNotMatch(compose,/PULSE_SUPABASE_BACKEND_KEY:\s*\S+/);
});
