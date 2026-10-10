import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const file = relative => readFileSync(new URL(relative, import.meta.url), "utf8");

test("shadow report defines response formatter and imports pure analyzer", () => {
  const source = file("../supabase/functions/pulse-shadow-report/index.ts");
  assert.match(source, /import\s*\{\s*analyze\s*\}\s*from\s*["']\.\/analysis\.mjs["']/);
  assert.match(source, /const json\s*=\s*\(/);
  assert.match(source, /rows\.map\(analyze\)/);
});

test("both manual and same-window shadow exits persist exact exit reserves", () => {
  const manual = file("../supabase/functions/pulse-exit-window/index.ts");
  const sameWindow = file("../supabase/functions/pulse-benchmark-feeds/index.ts");
  const manualEngine=file("../supabase/functions/pulse-exit-window/exit-engine-v2.mjs");
  const benchmarkEngine=file("../supabase/functions/pulse-benchmark-feeds/exit-engine-v2.mjs");
  assert.equal(manualEngine,benchmarkEngine);
  assert.match(benchmarkEngine,/exit_reserve_snapshot_v1\s*=/);
  assert.match(benchmarkEngine,/SHADOW_OBSERVED_RESERVES/);
  for (const source of [manual,sameWindow]) {
    assert.match(source,/from "\.\/exit-engine-v2\.mjs"/);
    assert.match(source,/applyExitV2\(/);
  }
});

test("shadow report is read-only and authenticated", () => {
  const source = file("../supabase/functions/pulse-shadow-report/index.ts");
  assert.match(source, /INVALID_USER_SESSION/);
  assert.match(source, /Authorization:auth/);
  assert.doesNotMatch(source, /method:\s*["'](?:PATCH|PUT|DELETE)["']/);
});
