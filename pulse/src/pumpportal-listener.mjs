import WebSocket from "ws";
import { monoNowNs, wallNowMs } from "./clock.mjs";
import { normalizePumpPortalTrade } from "./normalize.mjs";

export class PumpPortalListener {
  constructor(config, onTrade) {
    this.config = config;
    this.onTrade = onTrade;
    this.ws = null;
    this.closed = false;
    this.reconnectAttempt = 0;
    this.stats = { connected: false, messages: 0, normalized: 0, ignored: 0, reconnects: 0 };
  }

  start() {
    this.connect();
  }

  connect() {
    if (this.closed) return;
    const url = `wss://pumpportal.fun/api/data?api-key=${encodeURIComponent(this.config.pumpPortalApiKey)}`;
    const ws = new WebSocket(url, {
      perMessageDeflate: false,
      handshakeTimeout: 5000
    });
    this.ws = ws;

    ws.on("open", () => {
      this.reconnectAttempt = 0;
      this.stats.connected = true;
      const keys = this.config.wallets.filter((w) => w.enabled).map((w) => w.address);
      if (keys.length) ws.send(JSON.stringify({ method: "subscribeAccountTrade", keys }));
      console.log(`[pulse] PumpPortal conectado; ${keys.length} wallet(s) assinada(s)`);
      if (!keys.length) console.log("[pulse] API conectada. Aguardando wallet para assinar.");
    });

    ws.on("message", (data) => {
      const receivedMonoNs = monoNowNs();
      const receivedWallMs = wallNowMs();
      this.stats.messages++;
      try {
        const raw = JSON.parse(data.toString());
        const event = normalizePumpPortalTrade(raw, receivedWallMs);
        if (!event) {
          this.stats.ignored++;
          return;
        }
        this.stats.normalized++;
        this.onTrade(event, receivedMonoNs);
      } catch {
        this.stats.ignored++;
      }
    });

    ws.on("pong", () => { this.lastPongMs = Date.now(); });

    ws.on("error", (error) => {
      console.error("[pulse] websocket:", error?.message || "erro");
    });

    ws.on("close", () => {
      this.stats.connected = false;
      if (!this.closed) this.scheduleReconnect();
    });

    this.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 15000);
    this.pingTimer.unref?.();
  }

  scheduleReconnect() {
    this.stats.reconnects++;
    this.reconnectAttempt++;
    const delay = Math.min(10000, 500 * 2 ** Math.min(this.reconnectAttempt, 5));
    setTimeout(() => this.connect(), delay).unref?.();
  }

  close() {
    this.closed = true;
    clearInterval(this.pingTimer);
    this.ws?.close();
  }
}
