import { loadConfig } from "./config.mjs";
import { HotDecisionEngine } from "./decision.mjs";
import { AsyncColdSink } from "./sink.mjs";
import { PumpPortalListener } from "./pumpportal-listener.mjs";
import { MockListener } from "./mock-listener.mjs";

const config = loadConfig();
const sink = new AsyncColdSink(config);
const engine = new HotDecisionEngine(config);
const counters = { events: 0, pass: 0, skip: 0, decisionMsTotal: 0, decisionMsMax: 0 };

function onTrade(event, receivedMonoNs) {
  counters.events++;
  sink.enqueue({ kind: "event", event });

  const decision = engine.decide(event, receivedMonoNs);
  if (decision.decision === "PASS") counters.pass++;
  else counters.skip++;
  counters.decisionMsTotal += decision.receivedToDecisionMs;
  counters.decisionMsMax = Math.max(counters.decisionMsMax, decision.receivedToDecisionMs);

  sink.enqueue({
    kind: "signal",
    signature: event.signature,
    wallet: event.wallet,
    mint: event.mint,
    decision
  });

  const latency = decision.receivedToDecisionMs.toFixed(3);
  if (decision.decision === "PASS") {
    console.log(`[pulse] PASS ${event.wallet.slice(0, 6)}… ${event.mint.slice(0, 6)}… decision=${latency}ms shadow-only`);
  } else if (decision.reason !== "NOT_BUY") {
    console.log(`[pulse] SKIP ${decision.reason} decision=${latency}ms`);
  }
}

const listener = config.mock
  ? new MockListener(config, onTrade)
  : new PumpPortalListener(config, onTrade);

listener.start();

const health = setInterval(() => {
  const avg = counters.events ? counters.decisionMsTotal / counters.events : 0;
  console.log(JSON.stringify({
    component: "moedaverde-pulse",
    mode: config.mode,
    provider: config.mock ? "mock" : config.provider,
    connected: listener.stats.connected,
    watched_wallets: config.wallets.filter((w) => w.enabled).length,
    events: counters.events,
    pass: counters.pass,
    skip: counters.skip,
    decision_ms_avg: Number(avg.toFixed(3)),
    decision_ms_max: Number(counters.decisionMsMax.toFixed(3)),
    cold_queue: sink.queue.length,
    cold_written: sink.stats.written,
    cold_errors: sink.stats.errors,
    ts: new Date().toISOString()
  }));
}, config.healthIntervalMs);
health.unref?.();

async function shutdown(signal) {
  console.log(`[pulse] encerrando (${signal})`);
  clearInterval(health);
  listener.close();
  await sink.close();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

if (config.mock && config.wallets.length === 0) {
  console.log("[pulse] MOCK sem PULSE_WALLETS_JSON: eventos serão recebidos e classificados como SKIP/WALLET_NOT_WATCHED.");
}
