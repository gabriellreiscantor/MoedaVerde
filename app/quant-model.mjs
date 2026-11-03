// Pure view models for the Quant side of the MoedaVerde app (DEMO only).
import { ago } from "./pulse-model.mjs";

export const AGENT_ONLINE_MS = 3 * 60 * 1000;
const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function fmtBrl(v, { signed = true } = {}) {
  const n = num(v);
  if (n === null) return "—";
  const sign = !signed ? "" : n >= 0.005 ? "+" : n <= -0.005 ? "−" : "";
  return `${sign}R$ ${Math.abs(n).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const tone = v => { const n = num(v); return n === null ? "neutral" : n > 0 ? "up" : n < 0 ? "down" : "neutral"; };
const pct = v => { const n = num(v); return n === null ? "—" : Math.round(n * 100) + "%"; };

const DECISION_PT = {
  WOULD_TRADE: ["Entraria (simulação)", "sim"], BLOCKED: ["Bloqueado", "skip"], EXECUTE_DEMO: ["Enviando à DEMO", "sim"],
  EXECUTED_DEMO: ["Executado na DEMO", "pass"], EXECUTION_FAILED: ["Falhou ao executar", "fail"]
};
const DIRECTION_PT = { BUY: "Compra", SELL: "Venda", HOLD: "Aguardar" };

export function quantStatusModel({ settings = null, installations = [], decisions = [] } = {}, nowMs) {
  const agent = installations.filter(i => i.active !== false)
    .sort((a, b) => Date.parse(b.last_seen_at ?? 0) - Date.parse(a.last_seen_at ?? 0))[0] ?? null;
  const seen = Date.parse(agent?.last_seen_at ?? "");
  const online = Number.isFinite(seen) && nowMs - seen < AGENT_ONLINE_MS;
  const operating = settings?.operating_enabled === true;
  const mode = String(settings?.operating_mode ?? "SIMULATION").toUpperCase() === "DEMO_AUTO" ? "DEMO_AUTO" : "SIMULATION";
  return {
    online, operating, mode,
    agentTitle: agent ? (online ? "Agent conectado" : "Agent offline") : "Nenhum Agent instalado",
    agentDetail: agent ? `${agent.label || "Windows Agent"} · visto ${ago(agent.last_seen_at, nowMs)}` : "Instale o MoedaVerde no computador",
    modeLabel: !operating ? "Pausado" : mode === "DEMO_AUTO" ? "Automático na DEMO" : "Simulação",
    decisions: decisions.slice(0, 20).map(d => {
      const [label, kind] = DECISION_PT[d.decision] ?? [d.decision ?? "—", "skip"];
      return { kind, title: `${label} · ${d.symbol ?? "—"}`,
        detail: [DIRECTION_PT[d.direction] ?? d.direction, num(d.probability) !== null ? `prob. ${pct(d.probability)}` : null,
          d.block_reason ? String(d.block_reason).replace(/_/g, " ").toLowerCase() : null].filter(Boolean).join(" · "),
        when: ago(d.created_at, nowMs) };
    })
  };
}

export function quantResultsModel(actions = []) {
  const settled = actions.filter(a => ["WIN", "LOSS", "DRAW"].includes(a.result));
  const pnl = settled.reduce((s, a) => s + (num(a.pnl) ?? 0), 0);
  const wins = settled.filter(a => a.result === "WIN").length, losses = settled.filter(a => a.result === "LOSS").length;
  const decided = wins + losses;
  return {
    total: fmtBrl(pnl), totalTone: tone(pnl), count: settled.length,
    wins: String(wins), losses: String(losses), draws: String(settled.length - decided),
    winRate: decided ? Math.round(wins / decided * 100) + "%" : "—",
    open: String(actions.filter(a => a.result === "ABERTA" || !a.result).length),
    list: settled.slice(0, 30).map(a => ({ symbol: a.symbol ?? "—", direction: DIRECTION_PT[a.direction] ?? a.direction ?? "—",
      result: a.result === "WIN" ? "Ganhou" : a.result === "LOSS" ? "Perdeu" : "Empate",
      value: fmtBrl(a.pnl), tone: tone(a.pnl), stake: fmtBrl(a.stake, { signed: false }) }))
  };
}

// Accuracy per model from resolved predictions. A model with few outcomes is flagged.
export function quantModelsModel(models = [], outcomes = [], { minSample = 20 } = {}) {
  const stats = new Map();
  for (const o of outcomes) {
    if (typeof o.is_correct !== "boolean") continue;
    const s = stats.get(o.model_key) ?? { n: 0, ok: 0 };
    s.n++; if (o.is_correct) s.ok++;
    stats.set(o.model_key, s);
  }
  return models.map(m => {
    const s = stats.get(m.model_key) ?? { n: 0, ok: 0 };
    return { key: m.model_key, name: m.name || m.model_key, role: m.slot || m.family || "—",
      accuracy: s.n ? Math.round(s.ok / s.n * 100) + "%" : "—", sample: s.n, enough: s.n >= minSample,
      rate: s.n ? s.ok / s.n : null };
  }).sort((a, b) => (b.enough - a.enough) || ((b.rate ?? -1) - (a.rate ?? -1)));
}

// Risk settings the app lets the owner edit, with the same bounds as the operating panel.
export const QUANT_SETTING_FIELDS = [
  { key: "daily_target", label: "Meta do dia (R$)", min: 0, max: 1000000, step: 1 },
  { key: "daily_stop", label: "Perda máxima do dia (R$)", min: 0, max: 1000000, step: 1 },
  { key: "max_consecutive_losses", label: "Perdas seguidas até parar", min: 1, max: 50, step: 1 },
  { key: "max_trades_per_day", label: "Operações por dia", min: 1, max: 500, step: 1 },
  { key: "min_probability", label: "Confiança mínima (0 a 1)", min: 0.5, max: 0.99, step: 0.01 },
  { key: "min_margin", label: "Margem mínima", min: 0, max: 100, step: 1 }
];
export function validateQuantSettings(input) {
  const row = {}, errors = [];
  for (const f of QUANT_SETTING_FIELDS) {
    const v = Number(String(input[f.key] ?? "").replace(",", "."));
    if (!Number.isFinite(v) || v < f.min || v > f.max) errors.push(f.label);
    else row[f.key] = f.step >= 1 ? Math.round(v) : Math.round(v * 100) / 100;
  }
  return { row, errors };
}
