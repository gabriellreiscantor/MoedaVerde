import { monoNowNs, wallNowMs } from "./clock.mjs";
import { normalizePumpPortalTrade } from "./normalize.mjs";

const FALLBACK_WALLET = "AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV";
const MOCK_MINT = "91WNez8D22NwBssQbkzjy4s2ipFrzpmn5hfvWVe2aY5p";

export class MockListener {
  constructor(config, onTrade) {
    this.config = config;
    this.onTrade = onTrade;
    this.stats = { connected: true, messages: 0, normalized: 0, ignored: 0, reconnects: 0 };
    this.timer = null;
  }

  start() {
    const configured = this.config.wallets.find((w) => w.enabled)?.address || FALLBACK_WALLET;
    this.timer = setInterval(() => {
      const receivedMonoNs = monoNowNs();
      const receivedWallMs = wallNowMs();
      const raw = {
        signature: `mock-${receivedWallMs}`,
        mint: MOCK_MINT,
        traderPublicKey: configured,
        txType: "buy",
        solAmount: 0.25,
        tokenAmount: 100000,
        pool: "pump",
        timestamp: receivedWallMs - 15
      };
      this.stats.messages++;
      const event = normalizePumpPortalTrade(raw, receivedWallMs);
      if (event) {
        this.stats.normalized++;
        this.onTrade(event, receivedMonoNs);
      }
    }, 1000);
    this.timer.unref?.();
    console.log("[pulse] MOCK listener ativo");
  }

  close() {
    clearInterval(this.timer);
  }
}
