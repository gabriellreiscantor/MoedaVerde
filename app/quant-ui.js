// Quant screens for the MoedaVerde app (Hezilex DEMO only).
// The Quant engine itself runs in the operating panel (/web/) on the computer;
// this app shows its state and edits the owner's own risk limits (mv_settings).
import { quantStatusModel, quantResultsModel, quantModelsModel, QUANT_SETTING_FIELDS, validateQuantSettings } from "./quant-model.mjs";

const S = { settings: null, installations: [], decisions: [], actions: null, models: null, outcomes: [] };
const SETTINGS_COLS = "daily_target,daily_stop,max_consecutive_losses,max_trades_per_day,min_probability,min_margin,operating_enabled,operating_mode,updated_at";

async function loadStatus(ctx) {
  const uid = ctx.session.user.id, sb = ctx.sb;
  const [set, ins, dec] = await Promise.all([
    sb.from("mv_settings").select(SETTINGS_COLS).eq("user_id", uid).maybeSingle(),
    sb.from("mv_installations").select("install_id,label,platform,active,last_seen_at").eq("user_id", uid)
      .order("last_seen_at", { ascending: false }).limit(10),
    sb.from("mv_trade_decisions").select("symbol,direction,probability,decision,block_reason,created_at")
      .order("created_at", { ascending: false }).limit(20)
  ]);
  S.settings = set.data ?? null;
  S.installations = (ins.data ?? []).filter(i => i.platform !== "cloud");
  S.decisions = dec.data ?? [];
}
async function loadResults(ctx) {
  const { data } = await ctx.sb.from("lab_demo_actions").select("symbol,direction,stake,result,pnl,opened_at")
    .order("opened_at", { ascending: false }).limit(200);
  S.actions = data ?? [];
}
async function loadModels(ctx) {
  const [mods, outs] = await Promise.all([
    ctx.sb.from("mv_model_registry").select("model_key,name,family,slot,enabled").eq("enabled", true).order("slot", { ascending: true }),
    ctx.sb.from("lab_prediction_outcomes").select("model_key,is_correct,resolved_at").order("resolved_at", { ascending: false }).limit(500)
  ]);
  S.models = mods.data ?? []; S.outcomes = outs.data ?? [];
}

function signalsScreen(ctx) {
  const { esc } = ctx;
  const m = quantStatusModel({ settings: S.settings, installations: S.installations, decisions: S.decisions }, Date.now());
  return `
    ${ctx.header("Sinais", "O que o Quant está decidindo", `<span class="pill">DEMO</span>`)}
    <div class="dgrid top-grid">
    <section class="section status">
      <div class="dot ${m.online ? "on" : "off"}"></div>
      <div class="grow"><div class="status-title">${esc(m.agentTitle)}</div><div class="sub">${esc(m.agentDetail)}</div></div>
      <button class="btn small" data-qrefresh>Atualizar</button>
    </section>
    <div class="stats flush two">
      <div class="stat"><span>Operação</span><b>${esc(m.modeLabel)}</b></div>
      <div class="stat"><span>Conta</span><b>Hezilex DEMO</b></div>
    </div>
    </div>
    <p class="note">Ligar ou pausar a operação é feito no painel de operação, no computador onde o Quant roda.</p>
    <div class="h2">Últimas decisões</div>
    <div class="feed">${m.decisions.map(d => `
      <div class="item"><div class="sq ${d.kind}"></div><div class="grow"><div class="t">${esc(d.title)}</div><div class="sub">${esc(d.detail)}</div></div><div class="when">${esc(d.when)}</div></div>`).join("")
      || `<div class="empty">Nenhuma decisão registrada.</div>`}</div>`;
}

function modelsScreen(ctx) {
  const { esc } = ctx;
  if (!S.models) return `<div class="loading">Carregando…</div>`;
  const list = quantModelsModel(S.models, S.outcomes);
  return `
    ${ctx.header("Modelos", "Quem está acertando mais")}
    <p class="lead">Acerto de cada modelo nas últimas previsões já conferidas (preço 5 minutos depois).</p>
    <div class="list">${list.map((x, i) => `
      <div class="card"><div class="row">
        <div class="rank">${i + 1}</div>
        <div class="grow"><div class="t">${esc(x.name)}</div><div class="sub">${esc(x.role)} · ${x.sample} previsões</div></div>
        <div class="big">${esc(x.accuracy)}</div>
      </div>${x.enough ? "" : `<span class="tag">Poucas previsões: acerto pouco confiável</span>`}</div>`).join("")
      || `<div class="empty">Nenhum modelo ativo.</div>`}</div>
    <p class="note">Acertar a direção não é o mesmo que lucrar: o resultado em dinheiro está em Resultados.</p>`;
}

function resultsScreen(ctx) {
  const { esc } = ctx;
  if (!S.actions) return `<div class="loading">Carregando…</div>`;
  const m = quantResultsModel(S.actions);
  return `
    ${ctx.header("Resultados", "Operações na conta DEMO", `<span class="pill">DEMO</span>`)}
    <div class="dgrid side-grid"><div>
    <section class="hero">
      <div class="label">Resultado na DEMO · ${m.count} operações</div>
      <div class="value ${m.totalTone}">${esc(m.total)}</div>
      <div class="stats">
        <div class="stat"><span>Acerto</span><b>${esc(m.winRate)}</b></div>
        <div class="stat"><span>Ganhos</span><b>${esc(m.wins)}</b></div>
        <div class="stat"><span>Perdas</span><b>${esc(m.losses)}</b></div>
      </div>
    </section>
    </div><div>
    <div class="h2">Últimas operações</div>
    <div class="feed">${m.list.map(t => `
      <div class="item"><div class="grow"><div class="t">${esc(t.symbol)} · ${esc(t.direction)}</div><div class="sub">${esc(t.result)} · entrada ${esc(t.stake)}</div></div>
      <div class="right"><div class="big small-num ${t.tone}">${esc(t.value)}</div></div></div>`).join("")
      || `<div class="empty">Nenhuma operação fechada.</div>`}</div>
    </div></div>
    <p class="note">Conta DEMO: dinheiro fictício da corretora. O Quant nunca opera conta real.</p>`;
}

function settingsScreen(ctx) {
  const { esc } = ctx;
  const s = S.settings ?? {};
  const fields = QUANT_SETTING_FIELDS.map(f => `
    <label class="field"><span>${esc(f.label)}</span>
      <input inputmode="decimal" name="${f.key}" value="${esc(s[f.key] ?? "")}" data-min="${f.min}" data-max="${f.max}"></label>`).join("");
  return `
    ${ctx.header("Ajustes", "Regras de risco e conta")}
    <div class="dgrid side-grid"><div>
    <form class="section" id="quantSettings">
      <h2>Regras de risco</h2>
      <p class="sub">Quando qualquer limite é atingido, o Quant para de operar no dia.</p>
      <div class="fields">${fields}</div>
      <button class="btn primary" type="submit">Salvar regras</button>
    </form>
    </div><div>
    <section class="section">
      <h2>Operação</h2>
      <div class="kv"><span>Estado</span><b>${esc(s.operating_enabled ? (s.operating_mode === "DEMO_AUTO" ? "Automático na DEMO" : "Simulação") : "Pausado")}</b></div>
      <p class="note">Para ligar, pausar ou trocar o modo, use o painel de operação no computador onde o Quant roda.</p>
    </section>
    ${ctx.accountSection("/web/", "Painel de operação do Quant")}
    </div></div>`;
}

export const quant = {
  id: "quant", name: "Quant", tagline: "Previsões de 5 min na conta DEMO",
  tabs: [
    { id: "sinais", label: "Sinais", icon: `<path d="M3 12h4l3-7 4 14 3-7h4"/>` },
    { id: "modelos", label: "Modelos", icon: `<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>` },
    { id: "resultados", label: "Resultados", icon: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>` },
    { id: "ajustes", label: "Ajustes", icon: `<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>` }
  ],
  tabOf: name => name,
  async init() {},
  async sessionChanged() {},
  async render(name, _arg, ctx, paint) {
    if (name === "modelos") { paint(modelsScreen(ctx)); await loadModels(ctx); return paint(modelsScreen(ctx)); }
    if (name === "resultados") { paint(resultsScreen(ctx)); await loadResults(ctx); return paint(resultsScreen(ctx)); }
    if (name === "ajustes") { await loadStatus(ctx); return paint(settingsScreen(ctx)); }
    paint(`<div class="loading">Carregando…</div>`); await loadStatus(ctx); paint(signalsScreen(ctx));
    return ctx.every(15000, async () => { await loadStatus(ctx); paint(signalsScreen(ctx)); });
  },
  async onClick(t, ctx, paint) {
    if (t.dataset.qrefresh !== undefined) { await loadStatus(ctx); paint(signalsScreen(ctx)); return true; }
    return false;
  },
  async onSubmit(form, ctx) {
    if (form.id !== "quantSettings") return false;
    const input = Object.fromEntries(new FormData(form).entries());
    const { row, errors } = validateQuantSettings(input);
    if (errors.length) { ctx.toast("Confira: " + errors.join(", ")); return true; }
    const { error } = await ctx.sb.from("mv_settings")
      .upsert({ user_id: ctx.session.user.id, ...row, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    ctx.toast(error ? "Não consegui salvar." : "Regras salvas.");
    if (!error) S.settings = { ...(S.settings ?? {}), ...row };
    return true;
  },
  async onChange() { return false; }
};
