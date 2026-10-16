import { selectProbeWallets, MAX_PROBE_WALLETS } from "../../supabase/functions/pulse-benchmark-feeds/probe-rotation.mjs";
import {supabaseBackendHeaders} from './supabase-backend-headers.mjs';

// Cold-path registry sync: no DB read is performed during websocket callbacks.
// On extended database failure, fail closed by unsubscribing ALL wallets.
const DEFAULT_REFRESH_MS = 60_000;
const DEFAULT_STALE_MS = 180_000;
const ROTATION_MS = 120_000;

export class PulseRegistrySync {
  constructor({ url, key, userId, request = fetch, clock = Date.now,
    refreshMs = DEFAULT_REFRESH_MS, staleMs = DEFAULT_STALE_MS } = {}) {
    if (!/^https:\/\//.test(String(url||"")) ||
        !String(key||"") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(userId||""))) {
      throw new Error("Registry sync requires server-side Supabase URL, key and user UUID");
    }
    if (!(staleMs > refreshMs) || refreshMs < 10000) throw new RangeError("Invalid registry refresh interval");
    this.url = url.replace(/\/$/,"");
    this.key = key;
    this.userId = userId;
    this.request = request;
    this.clock = clock;
    this.refreshMs = refreshMs;
    this.staleMs = staleMs;
    this.rows = [];
    this.lastSuccessfulMs = null;
    this.errors = 0;
    this.lastError = null;
    this.lastCount = 0;
  }

  async refresh(maxSlots = MAX_PROBE_WALLETS) {
    const q = new URLSearchParams({
      select:"address,alias,category,enabled,max_copy_latency_ms,stake_multiplier",
      user_id:"eq."+this.userId, enabled:"eq.true", category:"in.(B,C)",
      order:"category.asc,created_at.desc",limit:"200",
    });
    try {
      const res = await this.request(this.url+"/rest/v1/pulse_wallets?"+q, {
        method:"GET",
        headers:supabaseBackendHeaders(this.key),
        signal:AbortSignal.timeout(8000),
      });
      if (!res?.ok) throw new Error("WALLET_REGISTRY_HTTP_"+(res?.status||"NO_RESPONSE"));
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error("INVALID_WALLET_REGISTRY_DATA");
      this.rows = rows;
      this.lastCount = rows.length;
      this.lastSuccessfulMs = this.clock();
      this.lastError = null;
    } catch (error) {
      this.errors++;
      this.lastError = String(error?.message || "REGISTRY_FETCH_FAILED").slice(0,100);
    }
    return this.selection(maxSlots);
  }

  selection(maxSlots = MAX_PROBE_WALLETS) {
    if(!Number.isInteger(maxSlots)||maxSlots<0||maxSlots>25)throw new RangeError('Invalid observer capacity');
    const now=this.clock();
    const healthy=this.lastSuccessfulMs!==null && now-this.lastSuccessfulMs < this.staleMs;
    const eligible=healthy?selectProbeWallets(this.rows,0,200).selected:[];
    const selected=healthy
      ? selectProbeWallets(this.rows,Math.floor(now/ROTATION_MS),Math.max(1,maxSlots))
      : {selected:[],counts:{total_available:0,selected_total:0},rotation_policy:"FAIL_CLOSED"};
    if(maxSlots===0){selected.selected=[];selected.counts={...selected.counts,selected_B:0,selected_C:0,selected_total:0};}
    return { ...selected,healthy,lastSuccessfulMs:this.lastSuccessfulMs,
      eligible,registryComplete:healthy&&this.lastCount<200,capacity:maxSlots,rotationMs:ROTATION_MS,
      rotation_policy:healthy?'B_PRIORITY_C_ROTATES_BY_120S_WINDOW':'FAIL_CLOSED',
      lastError:this.lastError,totalFetched:this.lastCount,fetchErrors:this.errors };
  }
}

