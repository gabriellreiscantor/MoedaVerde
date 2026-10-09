import WebSocket from "ws";
import { monoNowNs, wallNowMs } from "./clock.mjs";
import { normalizePumpDevTrade } from "./normalize.mjs";

const MAX_WALLETS_PER_CONNECTION = 5;

// A persistent SHADOW EVENT observer. NO transaction methods, no wallet keys.
// Token positions and exits are deliberately not simulated by this process yet.
export class PumpDevListener {
  constructor(config, onTrade, { Socket = WebSocket } = {}) {
    this.config = config;
    this.onTrade = onTrade;
    this.Socket = Socket;
    this.closed = false;
    this.ws = null;
    this.wallets = new Set();
    this.subscribed = new Set();
    this.connectionTimer = null;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.lastPongMs = 0;
    this.stats = {connected:false,messages:0,normalized:0,ignored:0,
      control_errors:0,reconnects:0,last_event_at:null,last_connected_at:null};
  }

  updateWallets(wallets) {
    if (!Array.isArray(wallets) || wallets.length > MAX_WALLETS_PER_CONNECTION)
      throw new RangeError("PumpDev wallet subscription cap is 5");
    const fresh = new Set();
    for (const wallet of wallets) {
      const value = String(wallet || "");
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value))
        throw new Error("Invalid wallet address in PumpDev subscription");
      fresh.add(value);
    }
    this.wallets = fresh;
    this.syncSubscriptions();
  }

  syncSubscriptions() {
    const ws = this.ws;
    if (!ws || ws.readyState !== this.Socket.OPEN) return;
    const old = [...this.subscribed].filter(wallet => !this.wallets.has(wallet));
    const added = [...this.wallets].filter(wallet => !this.subscribed.has(wallet));
    // Never briefly oversubscribe: remove old before adding replacements.
    if (old.length) {
      ws.send(JSON.stringify({method:"unsubscribeAccountTrade",keys:old}));
      old.forEach(wallet => this.subscribed.delete(wallet));
    }
    if (added.length) {
      ws.send(JSON.stringify({method:"subscribeAccountTrade",keys:added}));
      added.forEach(wallet => this.subscribed.add(wallet));
    }
  }

  start() { this.connect(); }

  connect() {
    if (this.closed || this.ws) return;
    let ws;
    try {
      ws = new this.Socket("wss://pumpdev.io/ws", {
        perMessageDeflate: false, handshakeTimeout: 8000
      });
    } catch (error) {
      this.stats.control_errors++;
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.subscribed.clear();
    const cleanup = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.subscribed.clear();
      this.stats.connected = false;
      clearInterval(this.pingTimer);
      clearTimeout(this.connectionTimer);
      this.pingTimer = null;
      this.connectionTimer = null;
      if (!this.closed) this.scheduleReconnect();
    };
    this.connectionTimer = setTimeout(() => {
      if (this.ws === ws && !this.stats.connected) ws.terminate();
    }, 12_000);
    ws.on("open", () => {
      if (this.closed) { ws.close(); return; }
      clearTimeout(this.connectionTimer);
      this.stats.connected = true;
      this.stats.last_connected_at = new Date().toISOString();
      this.reconnectAttempt = 0;
      this.lastPongMs = Date.now();
      try { this.syncSubscriptions(); }
      catch { this.stats.control_errors++; ws.terminate(); return; }
      this.pingTimer = setInterval(() => {
        if (ws.readyState !== this.Socket.OPEN) return;
        if (Date.now() - this.lastPongMs > 45_000) {
          this.stats.control_errors++;
          ws.terminate(); return;
        }
        ws.ping();
      }, 15_000);
    });
    ws.on("message", data => {
      const receivedMonoNs = monoNowNs();
      const receivedWallMs = wallNowMs();
      this.stats.messages++;
      try {
        const raw = JSON.parse(String(data));
        if (raw?.type === "error" || raw?.error) {
          this.stats.control_errors++; return;
        }
        const event = normalizePumpDevTrade(raw, receivedWallMs);
        if (!event || !this.wallets.has(event.wallet)) { this.stats.ignored++; return; }
        this.stats.normalized++;
        this.stats.last_event_at = new Date(receivedWallMs).toISOString();
        this.onTrade(event, receivedMonoNs);
      } catch { this.stats.ignored++; }
    });
    ws.on("pong", () => { if (this.ws === ws) this.lastPongMs = Date.now(); });
    ws.on("error", () => { this.stats.control_errors++; });
    ws.on("close", cleanup);
  }

  scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectAttempt++;
    this.stats.reconnects++;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempt - 1, 5));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  close() {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.connectionTimer);
    clearInterval(this.pingTimer);
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    this.subscribed.clear();
    this.stats.connected = false;
    if (ws) {
      try { ws.close(1000, "shadow-observer-stop"); } catch { ws.terminate(); }
    }
  }
}
