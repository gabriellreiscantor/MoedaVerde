import WebSocket from "ws";
import { monoNowNs, wallNowMs } from "./clock.mjs";
import { normalizePumpDevTrade } from "./normalize.mjs";
import { parsePumpDevCredential } from "./pumpdev-credential.mjs";

const ANONYMOUS_CAPACITY = 5;
const FREE_KEY_CAPACITY = 25; // Local ceiling, even if a paid tier allows more.
const VALID_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const AUTH_TIERS = ['free','starter','pro','whale','custom'];
const AUTH_REASONS = ['connection_limit','invalid_key','missing_key','key_missing','expired',
  'revoked','not_found','invalid','expired_key','key_expired','key_revoked','lookup_failed'];
const knownAuthValue = (value, allowed) => value == null ? 'MISSING' :
  allowed.includes(value) ? value : 'UNRECOGNIZED';

// Only fixed allowlisted labels reach health logs. A provider can echo a secret
// in any control-frame field, including status, tier or reason.
function describeAuth(raw) {
  const tier = typeof raw.tier === 'string' ? raw.tier.toLowerCase() : raw.tier;
  return {status:knownAuthValue(raw.status,['ok','free','error']),
    tier:knownAuthValue(tier,[...AUTH_TIERS,'anonymous','anon']),
    tier_exact:AUTH_TIERS.includes(raw.tier),
    reason:knownAuthValue(raw.reason,AUTH_REASONS)};
}

// A persistent SHADOW EVENT observer. NO transaction methods, no wallet keys.
// Token positions and exits are deliberately not simulated by this process yet.
export class PumpDevListener {
  constructor(config, onTrade, { Socket = WebSocket, onState = () => {}, ackTimeoutMs = 8000 } = {}) {
    this.config = config;
    this.onTrade = onTrade;
    this.Socket = Socket;
    this.onState = onState;
    this.ackTimeoutMs = ackTimeoutMs;
    const credential=parsePumpDevCredential(config.pumpDevApiKey||'');
    if(credential.error)throw new Error(credential.error);
    this.apiKey = credential.key;
    this.credentialInputKind = credential.inputKind;
    this.capacity = this.apiKey ? 0 : ANONYMOUS_CAPACITY;
    this.authState = this.apiKey ? 'WAITING_AUTH' : 'ANONYMOUS';
    this.authDiagnostic = null;
    this.pending = null;
    this.ackTimer = null;
    this.authTimer = null;
    this.subscriptionError = null;
    this.sessionUncertain = false;
    this.closed = false;
    this.ws = null;
    this.wallets = new Set();
    this.subscribed = new Set();
    this.connectionTimer = null;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.lastPongMs = 0;
    this.stats = {connected:false,upstream_connected:null,messages:0,normalized:0,ignored:0,
      control_errors:0,reconnects:0,last_event_at:null,last_connected_at:null,
      subscription_acks:0,partial_acks:0,unexpected_acks:0,ack_timeouts:0};
  }

  state() {
    const matched=this.wallets.size>0&&this.wallets.size===this.subscribed.size&&
      [...this.wallets].every(a=>this.subscribed.has(a));
    return {connected:this.stats.connected,upstreamConnected:this.stats.upstream_connected,
      capacity:this.capacity,authState:this.authState,authResponse:this.authDiagnostic,
      credentialInput:this.credentialInputKind,confirmed:[...this.subscribed],
      ready:matched&&!this.pending&&!this.subscriptionError&&!this.sessionUncertain&&this.capacity>0&&
        (!this.apiKey||this.authState==='AUTHENTICATED')&&this.stats.connected&&this.stats.upstream_connected===true,
      pending:this.pending?.method||null,error:this.subscriptionError};
  }

  notify() { this.onState(this.state()); }

  updateWallets(wallets) {
    if (!Array.isArray(wallets) || wallets.length > this.capacity)
      throw new RangeError("PumpDev wallet subscription capacity exceeded");
    const fresh = new Set();
    for (const wallet of wallets) {
      const value = String(wallet || "");
      if (!VALID_KEY.test(value))
        throw new Error("Invalid wallet address in PumpDev subscription");
      fresh.add(value);
    }
    const changed=fresh.size!==this.wallets.size||[...fresh].some(a=>!this.wallets.has(a));
    this.wallets = fresh;
    if(changed&&!this.sessionUncertain)this.subscriptionError=null;
    this.syncSubscriptions();
    this.notify();
  }

  syncSubscriptions() {
    const ws = this.ws;
    if (!ws || ws.readyState !== this.Socket.OPEN || this.pending || this.sessionUncertain) return;
    const old = [...this.subscribed].filter(wallet => !this.wallets.has(wallet));
    const added = [...this.wallets].filter(wallet => !this.subscribed.has(wallet));
    // Wait for the removal ACK before consuming its slots with replacements.
    if (old.length) {
      if(!this.subscriptionError)this.sendOperation('unsubscribeAccountTrade',old);
    } else if (added.length && !this.subscriptionError && this.capacity>0 &&
      (!this.apiKey||this.authState==='AUTHENTICATED')) {
      this.sendOperation('subscribeAccountTrade',added);
    }
  }

  sendOperation(method,keys) {
    const ws=this.ws;
    this.pending={method,keys:new Set(keys)};
    this.ackTimer=setTimeout(()=>{
      if(this.ws!==ws||!this.pending)return;
      this.pending=null;this.ackTimer=null;this.stats.ack_timeouts++;
      this.sessionUncertain=true;
      this.subscriptionError='SUBSCRIPTION_ACK_TIMEOUT';this.notify();
      // Reset unknown server state; reconnect never inherits confirmed slots.
      ws.terminate();
    },this.ackTimeoutMs);
    try { ws.send(JSON.stringify({method,keys})); }
    catch {this.stats.control_errors++;this.subscriptionError='SUBSCRIPTION_SEND_FAILED';ws.terminate();}
  }

  control(raw) {
    if(raw.type==='connectionStatus') {
      this.stats.upstream_connected=raw.connected===true?true:raw.connected===false?false:null;
      this.notify();return;
    }
    if(raw.type==='auth') {
      if(!this.apiKey)return; // Never raise capacity from an unsolicited anonymous auth frame.
      clearTimeout(this.authTimer);this.authTimer=null;
      this.authDiagnostic=describeAuth(raw);
      const accepted=raw.status==='ok'&&AUTH_TIERS.includes(raw.tier);
      this.authState=accepted?'AUTHENTICATED':'AUTH_REJECTED';
      this.capacity=accepted?FREE_KEY_CAPACITY:0;
      this.subscriptionError=accepted?null:'PROVIDER_AUTH_REJECTED';
      this.notify();return;
    }
    if(raw.type==='subscribed'||raw.type==='unsubscribed') {
      const p=this.pending,expected=p?.method==='subscribeAccountTrade'?'subscribed':'unsubscribed';
      if(!p||raw.type!==expected||raw.method!==p.method||!Array.isArray(raw.keys)||
        new Set(raw.keys).size!==raw.keys.length||raw.keys.some(k=>typeof k!=='string'||!p.keys.has(k))) {
        this.stats.unexpected_acks++;return;
      }
      clearTimeout(this.ackTimer);this.ackTimer=null;this.pending=null;
      for(const key of raw.keys) {
        if(raw.type==='subscribed')this.subscribed.add(key);else this.subscribed.delete(key);
      }
      this.stats.subscription_acks++;
      if(raw.keys.length!==p.keys.size) {
        this.stats.partial_acks++;this.subscriptionError='SUBSCRIPTION_PARTIAL_ACK';
      }
      this.notify();this.syncSubscriptions();return;
    }
    if(raw.type==='error'||raw.error) {
      this.stats.control_errors++;
      // Provider strings can contain identifiers; report only fixed local classifications.
      this.subscriptionError=raw.code==='SUBSCRIPTION_LIMIT'?'PROVIDER_SUBSCRIPTION_LIMIT':
        raw.code==='ACCOUNT_SUBSCRIBE_NORMALIZED'?'PROVIDER_REJECTED_WALLET_KEYS':'PROVIDER_CONTROL_ERROR';
      this.notify();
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
    this.pending=null;this.subscriptionError=null;this.sessionUncertain=false;
    this.capacity=this.apiKey?0:ANONYMOUS_CAPACITY;
    this.authState=this.apiKey?'WAITING_AUTH':'ANONYMOUS';
    this.authDiagnostic=null;
    this.stats.upstream_connected=null;
    this.notify();
    const cleanup = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.subscribed.clear();
      clearTimeout(this.ackTimer);clearTimeout(this.authTimer);
      this.ackTimer=null;this.authTimer=null;this.pending=null;
      this.stats.connected = false;
      this.stats.upstream_connected=null;
      this.capacity=this.apiKey?0:ANONYMOUS_CAPACITY;
      this.authState=this.apiKey?'WAITING_AUTH':'ANONYMOUS';
      this.authDiagnostic=null;
      this.notify();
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
      try {
        if(this.apiKey) {
          this.authTimer=setTimeout(()=>{
            if(this.ws!==ws)return;
            this.authState='AUTH_TIMEOUT';this.subscriptionError='PROVIDER_AUTH_TIMEOUT';
            this.authTimer=null;this.notify();
          },this.ackTimeoutMs);
          ws.send(JSON.stringify({method:'auth',key:this.apiKey}));
        } else this.syncSubscriptions();
        this.notify();
      }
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
      if(this.ws!==ws||this.closed)return;
      const receivedMonoNs = monoNowNs();
      const receivedWallMs = wallNowMs();
      this.stats.messages++;
      try {
        const raw = JSON.parse(String(data));
        if (raw?.error || raw?.type&&!['buy','sell'].includes(raw.type)) {
          this.control(raw);return;
        }
        const event = normalizePumpDevTrade(raw, receivedWallMs);
        if (!event || !this.wallets.has(event.wallet) || !this.subscribed.has(event.wallet) ||
          this.stats.upstream_connected!==true || this.capacity===0) { this.stats.ignored++; return; }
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

  close({terminate=false}={}) {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.connectionTimer);
    clearInterval(this.pingTimer);
    clearTimeout(this.ackTimer);clearTimeout(this.authTimer);
    this.ackTimer=null;this.authTimer=null;this.pending=null;
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    this.subscribed.clear();
    this.stats.connected = false;
    this.stats.upstream_connected=null;
    this.notify();
    if (ws) {
      try { if(terminate)ws.terminate();else ws.close(1000, "shadow-observer-stop"); } catch { ws.terminate(); }
    }
  }
}

