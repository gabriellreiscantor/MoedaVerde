// Pulse screens for the MoedaVerde app. Reads only; the one write is the
// owner's own wallet list (pulse_wallets, row-level security).
import { rankingModel, walletDetailModel, liveModel, resultsModel, shortAddress, ago , parseWalletList } from "./pulse-model.mjs";

const S = { ranking: null, rankingError: false, followed: [], period: "week", walletDays: 30, live: null, results: null };
const BACK = `<a class="back" href="#pulse/ranking"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Ranking</a>`;

async function loadRanking() {
  try {
    const res = await fetch(new URL("./data/ranking.json", import.meta.url), { cache: "no-store" });
    S.ranking = res.ok ? await res.json() : { wallets: {} }; S.rankingError = !res.ok;
  } catch { S.ranking = { wallets: {} }; S.rankingError = true; }
}
async function loadFollowed(ctx) {
  if (!ctx.session) { S.followed = []; return; }
  const { data } = await ctx.sb.from("pulse_wallets").select("id,address,alias,category,enabled").order("category");
  S.followed = data ?? [];
}
async function loadLive(ctx) {
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const since = midnight.toISOString(), sb = ctx.sb;
  const [sig, last, pass, skip] = await Promise.all([
    sb.from("pulse_signals").select("wallet,mint,decision,skip_reason,decision_ts").order("decision_ts", { ascending: false }).limit(20),
    sb.from("pulse_events").select("received_ts").order("received_ts", { ascending: false }).limit(1),
    sb.from("pulse_signals").select("*", { count: "exact", head: true }).gte("decision_ts", since).eq("decision", "PASS"),
    sb.from("pulse_signals").select("*", { count: "exact", head: true }).gte("decision_ts", since).eq("decision", "SKIP")
  ]);
  S.live = { signals: sig.data ?? [], lastEventAt: last.data?.[0]?.received_ts ?? null,
    passToday: pass.count ?? null, skipToday: skip.count ?? null };
}
async function loadResults(ctx) {
  const { data } = await ctx.sb.from("pulse_shadow_trades")
    .select("mint,status,shadow_stake_sol,exit_reason,net_pnl_sol,hold_ms,created_at")
    .order("created_at", { ascending: false }).limit(200);
  S.results = { trades: data ?? [] };
}

function rankingScreen(ctx) {
  const { esc } = ctx;
  const items = rankingModel(S.ranking, S.period, { followed: S.followed });
  const periods = [["week", "Semana"], ["month", "Mês"], ["all", "Sempre"]];
  const text = { week: "nos últimos 7 dias", month: "nos últimos 30 dias", all: "no melhor mês já analisado" }[S.period];
  const stake = S.ranking?.stake_usd ? `US$ ${S.ranking.stake_usd}` : "o valor escolhido";
  const cards = items.map(w => `
    <a class="card rank-card" href="#pulse/carteira/${esc(w.address)}">
      <div class="row">
        <div class="rank">${w.rank}</div>
        <div class="grow"><div class="addr">${esc(w.short)}</div><div class="sub">${esc(w.tag)}</div></div>
        <div><div class="big ${w.tone}">${esc(w.result)}</div><div class="sub" style="text-align:right">resultado</div></div>
      </div>
      <div class="stats">
        <div class="stat"><span>Acerto</span><b>${esc(w.winRate)}</b></div>
        <div class="stat"><span>Operações</span><b>${esc(w.trades)}</b></div>
        <div class="stat"><span>Pior queda</span><b>${esc(w.drawdown)}</b></div>
      </div>
      ${w.enough ? "" : `<span class="tag">Poucas operações: resultado pouco confiável</span>`}
    </a>`).join("");
  return `
    ${ctx.header("Ranking", "Carteiras que valem copiar", `<span class="pill">SIMULAÇÃO</span>`)}
    <div class="seg" role="tablist" aria-label="Período">
      ${periods.map(([id, label]) => `<button role="tab" data-period="${id}" aria-selected="${S.period === id}">${label}</button>`).join("")}
    </div>
    <p class="lead">Quanto você teria ganho copiando cada carteira ${text}, com <strong>${esc(stake)}</strong> por operação e entrada <strong>1 s depois</strong> do big player.</p>
    <div class="stats kpis desk-only">
      <div class="stat"><span>Carteiras analisadas</span><b>${items.length}</b></div>
      <div class="stat"><span>Com lucro no período</span><b class="${items.some(w => w.tone === "up") ? "up" : ""}">${items.filter(w => w.tone === "up").length}</b></div>
      <div class="stat"><span>Você segue</span><b>${S.followed.length}</b></div>
    </div>
    <div class="list rank-list">${cards || `<div class="empty">${S.rankingError ? "Não consegui carregar o ranking agora." :
      "Nenhuma carteira analisada ainda. Rode um backtest para preencher o ranking."}</div>`}</div>
    <p class="note">Simulação sobre o passado, com atraso, taxas e o impacto da sua própria compra. Não é lucro garantido.</p>`;
}

function walletScreen(address, ctx) {
  const { esc } = ctx;
  const m = walletDetailModel(S.ranking?.wallets?.[address], S.walletDays);
  const followed = S.followed.find(w => w.address === address);
  if (!m) return `${BACK}<div class="empty">Esta carteira ainda não foi analisada.</div>`;
  return `
    <header class="head">${BACK}<span class="sub">${esc(followed ? (followed.enabled === false ? "Pausada" : "Seguindo · categoria " + followed.category) : "Não seguida")}</span></header>
    <h1 class="title">${esc(m.short)}</h1>
    <p class="sub mono-wrap">${esc(m.address)}</p>
    <div class="seg" role="tablist" aria-label="Período">
      ${[7, 15, 30].map(d => `<button role="tab" data-days="${d}" aria-selected="${S.walletDays === d}">${d} dias</button>`).join("")}
    </div>
    <div class="dgrid wallet-grid">
    <section class="hero" aria-label="Resultado">
      <div class="label">Copiando com ${esc(m.stakeLabel)} por operação, entrada 1 s depois</div>
      <div class="value ${m.tone}">${esc(m.result)}</div>
      <div class="label">${esc(m.returnPct)} sobre o valor de cada entrada · últimos ${m.days} dias</div>
      <div class="stats two">
        <div class="stat"><span>Acerto</span><b>${esc(m.winRate)}</b></div>
        <div class="stat"><span>Operações</span><b>${esc(m.trades)}</b></div>
        <div class="stat"><span>Pior queda</span><b>${esc(m.drawdown)}</b></div>
        <div class="stat"><span>Melhor operação</span><b>${esc(m.best)}</b></div>
      </div>
      ${m.unknown ? `<p class="note" style="margin-top:10px">${esc(m.unknown)}.</p>` : ""}
      ${m.lowData ? `<span class="tag">Poucas operações neste período: resultado pouco confiável</span>` : ""}
    </section>
    <section class="section">
      <h2>Como sair da operação</h2>
      <div class="compare">
        <div class="main"><span>Regras do Pulse</span><b class="${m.rulesTone}">${esc(m.rules)}</b></div>
        <div><span>Vender junto com ele</span><b class="${m.mirrorTone}">${esc(m.mirror)}</b></div>
      </div>
    </section>
    <section class="section">
      <h2>Quanto o atraso custa</h2>
      <p class="sub">Resultado se você entrar mais rápido ou mais devagar que ele</p>
      <div class="bars">${m.delays.map(d => `
        <div class="bar${d.main ? " main" : ""}"><b class="${d.tone}">${esc(d.value)}</b><div class="track"><i class="${d.tone}" style="height:${d.heightPct}%"></i></div><span>${esc(d.label)}</span></div>`).join("")}</div>
    </section>
    </div>
    <div class="actions">
      ${followed ? `<a class="btn" href="#pulse/ajustes">Ajustar</a>` :
        `<button class="btn primary" data-follow="${esc(m.address)}"${ctx.session ? "" : " disabled"}>Seguir carteira</button>`}
      <a class="btn" href="#pulse/ranking">Voltar</a>
    </div>
    <p class="note">Analisada ${esc(ago(m.analyzedAt, Date.now()))}${m.coverage ? " · " + esc(m.coverage) : ""}. Seguir adiciona como "observando" (categoria C): o robô acompanha, mas não entra até você mudar em Ajustes.</p>`;
}

function liveScreen(ctx) {
  const { esc } = ctx;
  if (!S.live) return `<div class="loading">Carregando…</div>`;
  const m = liveModel(S.live, Date.now());
  return `
    ${ctx.header("Ao vivo", "O que o robô está vendo agora")}
    <div class="dgrid top-grid">
    <section class="section status">
      <div class="dot ${m.capturing ? "on" : "off"}"></div>
      <div class="grow"><div class="status-title">${esc(m.statusTitle)}</div><div class="sub">${esc(m.statusDetail)}</div></div>
      <button class="btn small" data-refresh>Atualizar</button>
    </section>
    <div class="stats flush">
      <div class="stat"><span>Aprovados hoje</span><b>${esc(m.passToday)}</b></div>
      <div class="stat"><span>Pulados hoje</span><b>${esc(m.skipToday)}</b></div>
      <div class="stat"><span>Compras simuladas</span><b>—</b></div>
    </div>
    </div>
    <p class="note">Compras simuladas aparecem aqui quando o robô em simulação for ligado no servidor.</p>
    <div class="h2">Últimas decisões</div>
    <div class="feed">${m.decisions.map(d => `
      <div class="item"><div class="sq ${d.kind}"></div><div class="grow"><div class="t">${esc(d.title)}</div><div class="sub">${esc(d.detail)}</div></div><div class="when">${esc(d.when)}</div></div>`).join("")
      || `<div class="empty">Nenhuma decisão registrada.</div>`}</div>`;
}

function resultsScreen(ctx) {
  const { esc } = ctx;
  if (!S.results) return `<div class="loading">Carregando…</div>`;
  const m = resultsModel(S.results.trades);
  return `
    ${ctx.header("Resultados", "Placar das operações do robô")}
    <div class="seg" role="tablist" aria-label="Tipo de resultado">
      <button role="tab" aria-selected="true">Simulado</button>
      <button role="tab" aria-selected="false" disabled>Real · desligado</button>
    </div>
    <div class="dgrid side-grid"><div>
    <section class="hero">
      <div class="label">Resultado simulado · ${m.count} operações fechadas</div>
      <div class="value ${m.totalTone}">${esc(m.total)}</div>
      <div class="stats">
        <div class="stat"><span>Ganhos</span><b>${esc(m.wins)}</b></div>
        <div class="stat"><span>Perdas</span><b>${esc(m.losses)}</b></div>
        <div class="stat"><span>Sem preço</span><b>${esc(m.unknown)}</b></div>
      </div>
    </section>
    <p class="note desk-only">Simulações antigas do Pulse (modelo da curva, custos parciais). Não é lucro real.</p>
    </div><div>
    <div class="h2">Operações fechadas</div>
    <div class="feed">${m.list.map(t => `
      <div class="item"><div class="grow"><div class="addr">${esc(t.mint)}</div><div class="sub">${esc(t.reason)} · ${esc(t.hold)}</div></div>
      <div class="right"><div class="big small-num ${t.tone}">${esc(t.pct)}</div><div class="sub">${esc(t.value)}</div></div></div>`).join("")
      || `<div class="empty">Nenhuma operação fechada ainda.</div>`}</div>
    </div></div>
    <p class="note mobile-only">Simulações antigas do Pulse (modelo da curva, custos parciais). Não é lucro real: a aba Real só liga quando o robô operar com dinheiro, com sua autorização.</p>`;
}

function settingsScreen(ctx) {
  const { esc } = ctx;
  const rows = S.followed.map(w => `
    <div class="setting">
      <div class="grow"><div class="addr">${esc(shortAddress(w.address))}</div><div class="sub">${esc(w.alias || "sem apelido")}</div></div>
      <select aria-label="Categoria de ${esc(shortAddress(w.address))}" data-cat="${esc(w.id)}">
        ${[["A", "A · confiável"], ["B", "B · teste"], ["C", "C · observar"], ["BLOCKED", "Bloqueada"]].map(([v, l]) =>
          `<option value="${v}"${w.category === v ? " selected" : ""}>${l}</option>`).join("")}
      </select>
      <button class="switch" role="switch" aria-checked="${w.enabled !== false}" aria-label="Ativa" data-enabled="${esc(w.id)}"></button>
    </div>`).join("");
  return `
    ${ctx.header("Ajustes", "Carteiras, robô e conta")}
    <div class="dgrid side-grid"><div>
    <form class="section" id="addWallets">
      <h2>Adicionar big players</h2>
      <p class="sub">Cole os endereços das carteiras (um por linha ou separados por vírgula). Só o endereço público, nunca chave ou frase secreta.</p>
      <label class="field"><span>Endereços</span><textarea name="wallets" rows="4" spellcheck="false" autocomplete="off" placeholder="Ex.: 7xKX…AsU"></textarea></label>
      <label class="field"><span>Como o robô trata</span><select name="category">
        <option value="B" selected>B · copiar em simulação</option><option value="C">C · só observar</option></select></label>
      <button class="btn primary" type="submit">Adicionar</button>
    </form>
    <section class="section">
      <h2>Carteiras seguidas</h2>
      <p class="sub">B entra em simulação; C só observa; bloqueada é ignorada. O interruptor pausa a carteira.</p>
      ${rows || `<div class="empty">Nenhuma carteira seguida.</div>`}
    </section>
    </div><div>
    <section class="section">
      <h2>Robô</h2>
      <div class="kv"><span>Modo</span><b>Simulação</b></div>
      <div class="kv"><span>Dinheiro real</span><b>Desligado</b></div>
      <div class="kv"><span>Valor por operação</span><b>0,01 SOL</b></div>
      <div class="kv"><span>Stop / alvo</span><b>−8% / +12%</b></div>
      <div class="kv"><span>Posições ao mesmo tempo</span><b>até 3</b></div>
      <p class="note">Esses são os padrões do robô em simulação. Mudar valores ou ligar dinheiro real é feito no servidor, com sua autorização.</p>
    </section>
    ${ctx.accountSection("/pulse/", "Painel completo do Pulse")}
    </div></div>`;
}

export const pulse = {
  id: "pulse", name: "Pulse", tagline: "Copia big players no pump.fun",
  tabs: [
    { id: "ranking", label: "Ranking", icon: `<path d="M8 21V11M16 21V5M12 21v-6M4 21h16"/>`, public: true },
    { id: "ao-vivo", label: "Ao vivo", icon: `<path d="M3 12h4l3-7 4 14 3-7h4"/>` },
    { id: "resultados", label: "Resultados", icon: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>` },
    { id: "ajustes", label: "Ajustes", icon: `<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>` }
  ],
  tabOf: name => (name === "carteira" ? "ranking" : name),
  async init(ctx) { await Promise.all([loadRanking(), loadFollowed(ctx)]); },
  async sessionChanged(ctx) { await loadFollowed(ctx); },
  async render(name, arg, ctx, paint) {
    if (name === "carteira") return paint(walletScreen(arg, ctx));
    if (name === "ao-vivo") {
      paint(liveScreen(ctx)); await loadLive(ctx); paint(liveScreen(ctx));
      return ctx.every(15000, async () => { await loadLive(ctx); paint(liveScreen(ctx)); });
    }
    if (name === "resultados") { paint(resultsScreen(ctx)); await loadResults(ctx); return paint(resultsScreen(ctx)); }
    if (name === "ajustes") { await loadFollowed(ctx); return paint(settingsScreen(ctx)); }
    return paint(rankingScreen(ctx));
  },
  async onClick(t, ctx, paint) {
    if (t.dataset.period) { S.period = t.dataset.period; paint(rankingScreen(ctx)); return true; }
    if (t.dataset.days) { S.walletDays = Number(t.dataset.days); paint(walletScreen(ctx.route().arg, ctx)); return true; }
    if (t.dataset.refresh !== undefined) { await loadLive(ctx); paint(liveScreen(ctx)); return true; }
    if (t.dataset.follow) {
      if (!ctx.session) return true;
      t.disabled = true;
      const { error } = await ctx.sb.from("pulse_wallets").insert({ user_id: ctx.session.user.id, address: t.dataset.follow,
        alias: "ranking", category: "C", enabled: true });
      if (error) { ctx.toast("Não consegui seguir agora."); t.disabled = false; return true; }
      await loadFollowed(ctx); ctx.toast("Carteira adicionada como observando."); paint(walletScreen(ctx.route().arg, ctx));
      return true;
    }
    if (t.dataset.enabled) {
      const w = S.followed.find(x => x.id === t.dataset.enabled);
      const next = !(w.enabled !== false);
      const { error } = await ctx.sb.from("pulse_wallets").update({ enabled: next }).eq("id", w.id);
      if (error) { ctx.toast("Não consegui salvar."); return true; }
      w.enabled = next; t.setAttribute("aria-checked", String(next)); ctx.toast(next ? "Carteira ativada." : "Carteira pausada.");
      return true;
    }
    return false;
  },
  async onSubmit(form, ctx) {
    if (form.id !== "addWallets") return false;
    const { valid, invalid, overflow } = parseWalletList(form.wallets.value, S.followed.map(w => w.address));
    if (!valid.length) { ctx.toast(invalid.length ? "Nenhum endereço válido." : "Nada novo para adicionar."); return true; }
    const category = form.category.value === "C" ? "C" : "B";
    const { error } = await ctx.sb.from("pulse_wallets").insert(valid.map(address =>
      ({ user_id: ctx.session.user.id, address, alias: "lista", category, enabled: true })));
    if (error) { ctx.toast("Não consegui adicionar agora."); return true; }
    await loadFollowed(ctx);
    ctx.toast(`${valid.length} carteira(s) adicionada(s)` + (invalid.length ? `, ${invalid.length} inválida(s) ignorada(s)` : "")
      + (overflow ? `, ${overflow} acima do limite de 25` : "") + ".");
    form.reset();
    document.getElementById("screen").innerHTML = settingsScreen(ctx);
    return true;
  },
  async onChange(el, ctx) {
    if (!el.matches("select[data-cat]")) return false;
    const { error } = await ctx.sb.from("pulse_wallets").update({ category: el.value }).eq("id", el.dataset.cat);
    ctx.toast(error ? "Não consegui salvar." : "Categoria salva.");
    if (!error) { const w = S.followed.find(x => x.id === el.dataset.cat); if (w) w.category = el.value; }
    return true;
  }
};
