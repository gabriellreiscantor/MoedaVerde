// Pulse mobile app: Ranking, Carteira, Ao vivo, Resultados, Ajustes.
// Reads only; the one write is the owner's own wallet list (pulse_wallets,
// protected by row-level security). No trading, keys or orders here.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "../../web/config.js";
import { rankingModel, walletDetailModel, liveModel, resultsModel, shortAddress, ago } from "./app-model.mjs";

const sb = createClient(CONFIG.supabaseUrl, CONFIG.publishableKey,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { session: null, ranking: null, rankingError: false, followed: [], period: "week", walletDays: 30,
  live: null, results: null, liveTimer: null };

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
}
function route() {
  const h = decodeURIComponent(location.hash.replace(/^#/, "")) || "ranking";
  const [name, arg] = h.split("/");
  return { name, arg };
}
const LOGO = `<div class="logo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h4l3-7 4 12 3-5h4"/></svg></div>`;
const BACK = `<a class="back" href="#ranking"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Ranking</a>`;

// ---------- data ----------
async function loadRanking() {
  try {
    const res = await fetch("./data/ranking.json", { cache: "no-store" });
    state.ranking = res.ok ? await res.json() : { wallets: {} };
    state.rankingError = !res.ok;
  } catch { state.ranking = { wallets: {} }; state.rankingError = true; }
}
async function loadFollowed() {
  if (!state.session) { state.followed = []; return; }
  const { data } = await sb.from("pulse_wallets").select("id,address,alias,category,enabled").order("category");
  state.followed = data ?? [];
}
async function loadLive() {
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const since = midnight.toISOString();
  const [sig, last, pass, skip] = await Promise.all([
    sb.from("pulse_signals").select("wallet,mint,decision,skip_reason,decision_ts").order("decision_ts", { ascending: false }).limit(20),
    sb.from("pulse_events").select("received_ts").order("received_ts", { ascending: false }).limit(1),
    sb.from("pulse_signals").select("*", { count: "exact", head: true }).gte("decision_ts", since).eq("decision", "PASS"),
    sb.from("pulse_signals").select("*", { count: "exact", head: true }).gte("decision_ts", since).eq("decision", "SKIP")
  ]);
  state.live = { signals: sig.data ?? [], lastEventAt: last.data?.[0]?.received_ts ?? null,
    passToday: pass.count ?? null, skipToday: skip.count ?? null, error: Boolean(sig.error) };
}
async function loadResults() {
  const { data, error } = await sb.from("pulse_shadow_trades")
    .select("mint,status,shadow_stake_sol,exit_reason,net_pnl_sol,hold_ms,created_at")
    .order("created_at", { ascending: false }).limit(200);
  state.results = { trades: data ?? [], error: Boolean(error) };
}

// ---------- screens ----------
function rankingScreen() {
  const items = rankingModel(state.ranking, state.period, { followed: state.followed });
  const periods = [["week", "Semana"], ["month", "Mês"], ["all", "Sempre"]];
  const text = { week: "nos últimos 7 dias", month: "nos últimos 30 dias", all: "no melhor mês já analisado" }[state.period];
  const stake = state.ranking?.stake_usd ? `US$ ${state.ranking.stake_usd}` : "o valor escolhido";
  const cards = items.map(w => `
    <a class="card" href="#carteira/${esc(w.address)}">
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
    <header class="head">
      <div class="brand">${LOGO}<div><h1>Ranking</h1><p>Carteiras que valem copiar</p></div></div>
      <span class="pill">SIMULAÇÃO</span>
    </header>
    <div class="seg" role="tablist" aria-label="Período">
      ${periods.map(([id, label]) => `<button role="tab" data-period="${id}" aria-selected="${state.period === id}">${label}</button>`).join("")}
    </div>
    <p class="lead">Quanto você teria ganho copiando cada carteira ${text}, com <strong>${esc(stake)}</strong> por operação e entrada <strong>1 s depois</strong> do big player.</p>
    <div class="list">${cards || `<div class="empty">${state.rankingError ? "Não consegui carregar o ranking agora." :
      "Nenhuma carteira analisada ainda. Rode um backtest para preencher o ranking."}</div>`}</div>
    <p class="note">Simulação sobre o passado, com atraso, taxas e o impacto da sua própria compra. Não é lucro garantido.</p>`;
}

function walletScreen(address) {
  const entry = state.ranking?.wallets?.[address];
  const m = walletDetailModel(entry, state.walletDays);
  const followed = state.followed.find(w => w.address === address);
  if (!m) return `${BACK}<div class="empty">Esta carteira ainda não foi analisada.</div>`;
  return `
    <header class="head">${BACK}<span class="sub">${esc(followed ? (followed.enabled === false ? "Pausada" : "Seguindo · categoria " + followed.category) : "Não seguida")}</span></header>
    <h1 style="margin:0;font-size:24px;font-weight:800;letter-spacing:-.02em">${esc(m.short)}</h1>
    <p class="sub" style="font-family:var(--mono);word-break:break-all;margin:4px 0 14px">${esc(m.address)}</p>
    <div class="seg" role="tablist" aria-label="Período">
      ${[7, 15, 30].map(d => `<button role="tab" data-days="${d}" aria-selected="${state.walletDays === d}">${d} dias</button>`).join("")}
    </div>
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
    <div class="actions">
      ${followed ? `<a class="btn" href="#ajustes">Ajustar</a>` :
        `<button class="btn primary" data-follow="${esc(m.address)}"${state.session ? "" : " disabled"}>Seguir carteira</button>`}
      <a class="btn" href="#ranking">Voltar</a>
    </div>
    <p class="note">Analisada ${esc(ago(m.analyzedAt, Date.now()))}${m.coverage ? " · " + esc(m.coverage) : ""}. Seguir adiciona como "observando" (categoria C): o robô acompanha, mas não entra até você mudar em Ajustes.</p>`;
}

function liveScreen() {
  if (!state.live) return `<div class="loading">Carregando…</div>`;
  const m = liveModel(state.live, Date.now());
  return `
    <header class="head"><div><h1>Ao vivo</h1><p>O que o robô está vendo agora</p></div></header>
    <section class="section status">
      <div class="dot ${m.capturing ? "on" : "off"}"></div>
      <div class="grow"><div style="font-size:16px;font-weight:700">${esc(m.statusTitle)}</div><div class="sub">${esc(m.statusDetail)}</div></div>
      <button class="btn small" data-refresh>Atualizar</button>
    </section>
    <div class="stats" style="margin:0 0 4px">
      <div class="stat"><span>Aprovados hoje</span><b>${esc(m.passToday)}</b></div>
      <div class="stat"><span>Pulados hoje</span><b>${esc(m.skipToday)}</b></div>
      <div class="stat"><span>Compras simuladas</span><b>—</b></div>
    </div>
    <p class="note" style="margin-top:6px">Compras simuladas aparecem aqui quando o robô em simulação for ligado no servidor.</p>
    <div class="h2">Últimas decisões</div>
    <div class="feed">${m.decisions.map(d => `
      <div class="item"><div class="sq ${d.kind}"></div><div class="grow"><div class="t">${esc(d.title)}</div><div class="sub">${esc(d.detail)}</div></div><div class="when">${esc(d.when)}</div></div>`).join("")
      || `<div class="empty">Nenhuma decisão registrada.</div>`}</div>`;
}

function resultsScreen() {
  if (!state.results) return `<div class="loading">Carregando…</div>`;
  const m = resultsModel(state.results.trades);
  return `
    <header class="head"><div><h1>Resultados</h1><p>Placar das operações do robô</p></div></header>
    <div class="seg" role="tablist" aria-label="Tipo de resultado">
      <button role="tab" aria-selected="true">Simulado</button>
      <button role="tab" aria-selected="false" disabled>Real · desligado</button>
    </div>
    <section class="hero">
      <div class="label">Resultado simulado · ${m.count} operações fechadas</div>
      <div class="value ${m.totalTone}">${esc(m.total)}</div>
      <div class="stats">
        <div class="stat"><span>Ganhos</span><b>${esc(m.wins)}</b></div>
        <div class="stat"><span>Perdas</span><b>${esc(m.losses)}</b></div>
        <div class="stat"><span>Sem preço</span><b>${esc(m.unknown)}</b></div>
      </div>
    </section>
    <div class="h2">Operações fechadas</div>
    <div class="feed">${m.list.map(t => `
      <div class="item"><div class="grow"><div class="addr">${esc(t.mint)}</div><div class="sub">${esc(t.reason)} · ${esc(t.hold)}</div></div>
      <div style="text-align:right"><div class="big ${t.tone}" style="font-size:15px">${esc(t.pct)}</div><div class="sub">${esc(t.value)}</div></div></div>`).join("")
      || `<div class="empty">Nenhuma operação fechada ainda.</div>`}</div>
    <p class="note">Simulações antigas do Pulse (modelo da curva, custos parciais). Não é lucro real: a aba Real só liga quando o robô operar com dinheiro, com sua autorização.</p>`;
}

function settingsScreen() {
  const email = state.session?.user?.email ?? "";
  const rows = state.followed.map(w => `
    <div class="setting">
      <div class="grow"><div class="addr">${esc(shortAddress(w.address))}</div><div class="sub">${esc(w.alias || "sem apelido")}</div></div>
      <select aria-label="Categoria de ${esc(shortAddress(w.address))}" data-cat="${esc(w.id)}">
        ${[["A", "A · confiável"], ["B", "B · teste"], ["C", "C · observar"], ["BLOCKED", "Bloqueada"]].map(([v, l]) =>
          `<option value="${v}"${w.category === v ? " selected" : ""}>${l}</option>`).join("")}
      </select>
      <button class="switch" role="switch" aria-checked="${w.enabled !== false}" aria-label="Ativa" data-enabled="${esc(w.id)}"></button>
    </div>`).join("");
  return `
    <header class="head"><div><h1>Ajustes</h1><p>Carteiras, robô e conta</p></div></header>
    <section class="section">
      <h2>Carteiras seguidas</h2>
      <p class="sub">B entra em simulação; C só observa; bloqueada é ignorada. O interruptor pausa a carteira.</p>
      ${rows || `<div class="empty">Nenhuma carteira seguida.</div>`}
    </section>
    <section class="section">
      <h2>Robô</h2>
      <div class="kv"><span>Modo</span><b>Simulação</b></div>
      <div class="kv"><span>Dinheiro real</span><b>Desligado</b></div>
      <div class="kv"><span>Valor por operação</span><b>0,01 SOL</b></div>
      <div class="kv"><span>Stop / alvo</span><b>−8% / +12%</b></div>
      <div class="kv"><span>Posições ao mesmo tempo</span><b>até 3</b></div>
      <p class="note">Esses são os padrões do robô em simulação. Mudar valores ou ligar dinheiro real é feito no servidor, com sua autorização.</p>
    </section>
    <section class="section">
      <h2>Conta</h2>
      <div class="kv"><span>Entrou como</span><b style="font-family:var(--sans)">${esc(email)}</b></div>
      <div class="actions" style="margin-top:12px">
        <a class="btn" href="../">Painel completo</a>
        <button class="btn" data-logout>Sair</button>
      </div>
      <p class="note">Para instalar no celular: no Safari, Compartilhar › Adicionar à Tela de Início; no Chrome, menu › Instalar app.</p>
    </section>`;
}

function loginScreen(error = "") {
  return `
    <header class="head"><div class="brand">${LOGO}<div><h1>Pulse</h1><p>Entre para ver o robô</p></div></div></header>
    <form class="login" id="loginForm">
      <label>E-mail<input id="email" type="email" autocomplete="username" required></label>
      <label>Senha<input id="password" type="password" autocomplete="current-password" required></label>
      ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ""}
      <button class="btn primary" type="submit">Entrar</button>
    </form>
    <p class="note">O Ranking abre sem login. Ao vivo, Resultados e Ajustes precisam da sua conta.</p>`;
}

// ---------- render & events ----------
async function render() {
  const r = route();
  document.querySelectorAll(".tabbar a").forEach(a => {
    const tab = r.name === "carteira" ? "ranking" : r.name;
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  clearInterval(state.liveTimer);
  const screen = $("screen");
  const needsLogin = ["ao-vivo", "resultados", "ajustes"].includes(r.name);
  if (needsLogin && !state.session) { screen.innerHTML = loginScreen(); bindLogin(); return; }
  if (r.name === "carteira") screen.innerHTML = walletScreen(r.arg);
  else if (r.name === "ao-vivo") {
    screen.innerHTML = liveScreen();
    await loadLive(); screen.innerHTML = liveScreen();
    state.liveTimer = setInterval(async () => { await loadLive(); if (route().name === "ao-vivo") screen.innerHTML = liveScreen(); }, 15000);
  } else if (r.name === "resultados") {
    screen.innerHTML = resultsScreen();
    await loadResults(); screen.innerHTML = resultsScreen();
  } else if (r.name === "ajustes") { await loadFollowed(); screen.innerHTML = settingsScreen(); }
  else screen.innerHTML = rankingScreen();
}

function bindLogin() {
  const form = $("loginForm");
  if (!form) return;
  form.onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    if (error) { $("screen").innerHTML = loginScreen("E-mail ou senha incorretos."); bindLogin(); }
  };
}

document.addEventListener("click", async e => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.period) { state.period = t.dataset.period; $("screen").innerHTML = rankingScreen(); }
  else if (t.dataset.days) { state.walletDays = Number(t.dataset.days); $("screen").innerHTML = walletScreen(route().arg); }
  else if (t.dataset.refresh !== undefined) { await loadLive(); $("screen").innerHTML = liveScreen(); }
  else if (t.dataset.logout !== undefined) { await sb.auth.signOut(); location.hash = "#ranking"; }
  else if (t.dataset.follow) {
    if (!state.session) return;
    t.disabled = true;
    const { error } = await sb.from("pulse_wallets").insert({ user_id: state.session.user.id, address: t.dataset.follow,
      alias: "ranking", category: "C", enabled: true });
    if (error) { toast("Não consegui seguir agora."); t.disabled = false; return; }
    await loadFollowed(); toast("Carteira adicionada como observando."); $("screen").innerHTML = walletScreen(route().arg);
  } else if (t.dataset.enabled) {
    const w = state.followed.find(x => x.id === t.dataset.enabled);
    const next = !(w.enabled !== false);
    const { error } = await sb.from("pulse_wallets").update({ enabled: next }).eq("id", w.id);
    if (error) { toast("Não consegui salvar."); return; }
    w.enabled = next; t.setAttribute("aria-checked", String(next)); toast(next ? "Carteira ativada." : "Carteira pausada.");
  }
});
document.addEventListener("change", async e => {
  const s = e.target.closest("select[data-cat]");
  if (!s) return;
  const { error } = await sb.from("pulse_wallets").update({ category: s.value }).eq("id", s.dataset.cat);
  toast(error ? "Não consegui salvar." : "Categoria salva.");
  if (!error) { const w = state.followed.find(x => x.id === s.dataset.cat); if (w) w.category = s.value; }
});

window.addEventListener("hashchange", render);
sb.auth.onAuthStateChange((_event, session) => {
  const changed = Boolean(session) !== Boolean(state.session);
  state.session = session;
  if (changed) loadFollowed().then(render);
});
const [{ data }] = await Promise.all([sb.auth.getSession(), loadRanking()]);
state.session = data?.session ?? null;
await loadFollowed();
render();
