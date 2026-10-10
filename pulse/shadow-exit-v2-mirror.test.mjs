import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const a=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/exit-engine-v2.mjs",import.meta.url),"utf8");
const b=readFileSync(new URL("../supabase/functions/pulse-exit-window/exit-engine-v2.mjs",import.meta.url),"utf8");
const c=readFileSync(new URL("../supabase/functions/pulse-exit-window/quote-diagnostics.mjs",import.meta.url),"utf8");
const d=readFileSync(new URL("../supabase/functions/pulse-benchmark-feeds/quote-diagnostics.mjs",import.meta.url),"utf8");
test("Both exit engines and quote guards are byte-identical",()=>{assert.equal(a,b);assert.equal(c,d)});
