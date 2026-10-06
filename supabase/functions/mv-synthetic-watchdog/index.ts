import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const SITE_ROOT = "https://moedaverde.vercel.app/web/";
const VERSION_URL = SITE_ROOT + "version.json";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

function cors(extra: Record<string,string> = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extra
  };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: cors() });
}
function ms(start: number) {
  return Math.max(0, Math.round(performance.now() - start));
}
async function timedFetch(url: string, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(url + (url.includes("?") ? "&" : "?") + "watchdog=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal,
      headers: { "User-Agent": "MoedaVerde-Synthetic-Watchdog/1.0" }
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, latency_ms: ms(started), text };
  } catch (error) {
    return { ok: false, status: 0, latency_ms: ms(started), text: "", error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
function sourceFrom(req: Request) {
  const url = new URL(req.url);
  const raw = String(url.searchParams.get("source") || "manual").toLowerCase();
  return ["supabase-cron","github-actions","manual"].includes(raw) ? raw : "manual";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors() });
  if (!["GET","POST"].includes(req.method)) return json({ error: "method_not_allowed" }, 405);

  const source = sourceFrom(req);
  const checkedAt = new Date().toISOString();
  const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  const secretKey = secretKeys["default"];
  if (!secretKey || !SUPABASE_URL) return json({ ok: false, error: "watchdog_backend_unavailable", checked_at: checkedAt }, 503);

  const supabase = createClient(SUPABASE_URL, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const [versionProbe, pageProbe] = await Promise.all([
    timedFetch(VERSION_URL),
    timedFetch(SITE_ROOT)
  ]);

  let build: string | null = null;
  let versionJsonOk = false;
  if (versionProbe.ok) {
    try {
      const parsed = JSON.parse(versionProbe.text);
      build = typeof parsed?.build === "string" ? parsed.build : null;
      versionJsonOk = !!build && parsed?.auto_reload === false;
    } catch {}
  }
  const pageContentOk = pageProbe.ok && /MoedaVerde/i.test(pageProbe.text) && /id=["']app["']/i.test(pageProbe.text);
  const siteOk = versionProbe.ok && pageProbe.ok && versionJsonOk && pageContentOk;

  const dbStarted = performance.now();
  const { data: release, error: dbError } = await supabase
    .from("mv_agent_releases")
    .select("version,channel,platform,published_at")
    .eq("active", true)
    .eq("channel", "stable")
    .eq("platform", "windows-x64")
    .order("published_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const dbLatency = ms(dbStarted);
  const dbOk = !dbError && !!release?.version;

  const ok = siteOk && dbOk;
  const row = {
    source,
    ok,
    site_ok: siteOk,
    site_status: versionProbe.status || pageProbe.status || 0,
    site_latency_ms: Math.max(versionProbe.latency_ms, pageProbe.latency_ms),
    site_build: build,
    db_ok: dbOk,
    db_latency_ms: dbLatency,
    details: {
      version_status: versionProbe.status,
      page_status: pageProbe.status,
      version_json_ok: versionJsonOk,
      page_content_ok: pageContentOk,
      stable_agent_version: release?.version ?? null,
      db_error: dbError?.message ?? null,
      runtime: "supabase-edge",
      probe_version: 1
    },
    checked_at: checkedAt
  };

  // Hard cap write rate per source to prevent public-probe spam.
  const { data: latest } = await supabase
    .from("mv_synthetic_checks")
    .select("checked_at")
    .eq("source", source)
    .order("checked_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const latestMs = latest?.checked_at ? new Date(latest.checked_at).getTime() : 0;
  if (!latestMs || Date.now() - latestMs > 30000) {
    await supabase.from("mv_synthetic_checks").insert(row);
  }

  if (Math.random() < 0.05) {
    await supabase.from("mv_synthetic_checks").delete().lt("checked_at", new Date(Date.now() - 14 * 86400000).toISOString());
  }

  return json({
    ok,
    source,
    checked_at: checkedAt,
    site: {
      ok: siteOk,
      status: row.site_status,
      latency_ms: row.site_latency_ms,
      build,
      version_json_ok: versionJsonOk,
      page_content_ok: pageContentOk
    },
    supabase: {
      ok: dbOk,
      latency_ms: dbLatency,
      stable_agent_version: release?.version ?? null
    }
  }, ok ? 200 : 503);
});
