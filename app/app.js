// MoedaVerde app shell: one login, one look, two systems (Pulse and Quant).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";
import { CONFIG } from "/web/config.js";
import { pulse } from "./pulse-ui.js";
import { quant } from "./quant-ui.js";

const SYSTEMS = { pulse, quant };
const LEGACY = { ranking: "pulse/ranking", "ao-vivo": "pulse/ao-vivo", resultados: "pulse/resultados", ajustes: "pulse/ajustes" };
const sb = createClient(CONFIG.supabaseUrl, CONFIG.publishableKey,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let session = null, renderToken = 0, timers = [];

function route() {
  let h = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (LEGACY[h.split("/")[0]]) h = LEGACY[h.split("/")[0]] + h.slice(h.split("/")[0].length);
  const [sys, name, ...rest] = h.split("/");
  if (!SYSTEMS[sys]) return { sys: null };
  return { sys, name: name || SYSTEMS[sys].tabs[0].id, arg: rest.join("/") };
}
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
}
const LOGO = `<div class="logo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h4l3-7 4 12 3-5h4"/></svg></div>`;

function makeCtx(sys) {
  return {
    sb, esc, toast, route, session,
    every(ms, fn) { timers.push(setInterval(fn, ms)); },
    header(title, subtitle, right = "") {
      return `<div class="sysbar"><a class="syschip" href="#inicio" aria-label="Trocar de sistema">${LOGO}<span>MoedaVerde · <b>${esc(SYSTEMS[sys].name)}</b></span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></a>${right}</div>
        <header class="head"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${right ? `<div class="head-right">${right}</div>` : ""}</header>`;
    },
    accountSection(panelHref, panelLabel) {
      return `<section class="section">
        <h2>Conta</h2>
        <div class="kv"><span>Entrou como</span><b class="plain">${esc(session?.user?.email ?? "")}</b></div>
        <div class="actions">
          <a class="btn" href="${esc(panelHref)}">${esc(panelLabel)}</a>
          <button class="btn" data-logout>Sair</button>
        </div>
        <a class="btn ghost" href="#inicio">Trocar para ${sys === "pulse" ? "Quant" : "Pulse"}</a>
        <p class="note mobile-only">Para instalar no celular: no Safari, Compartilhar › Adicionar à Tela de Início; no Chrome, menu › Instalar app.</p>
      </section>`;
    }
  };
}

function launcherScreen() {
  const card = s => `
    <a class="card system" href="#${s.id}/${s.tabs[0].id}">
      <div class="row"><div class="sysicon"><svg viewBox="0 0 24 24" aria-hidden="true">${s.tabs[0].icon}</svg></div>
        <div class="grow"><div class="system-name">${esc(s.name)}</div><div class="sub">${esc(s.tagline)}</div></div>
        <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></div>
      <div class="chips">${s.tabs.map(t => `<span>${esc(t.label)}</span>`).join("")}</div>
    </a>`;
  return `
    <header class="head launcher-head"><div class="brand">${LOGO}<div><h1>MoedaVerde</h1><p>${session ? "Escolha o sistema" : "Entre e escolha o sistema"}</p></div></div></header>
    <div class="list">${card(pulse)}${card(quant)}</div>
    ${session ? `<p class="note">Entrou como ${esc(session.user.email)} · <button class="linkbtn" data-logout>Sair</button></p>` :
      `<p class="note">O Ranking do Pulse abre sem login; o resto pede sua conta.</p>`}`;
}

function loginScreen(error = "") {
  return `
    <header class="head"><div class="brand">${LOGO}<div><h1>MoedaVerde</h1><p>Entre com sua conta</p></div></div></header>
    <form class="login" id="loginForm">
      <label>E-mail<input id="email" type="email" autocomplete="username" required></label>
      <label>Senha<input id="password" type="password" autocomplete="current-password" required></label>
      ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ""}
      <button class="btn primary" type="submit">Entrar</button>
      <a class="btn ghost" href="#inicio">Voltar</a>
    </form>`;
}

function renderTabbar(r) {
  const nav = $("tabbar");
  if (!r.sys) { nav.hidden = true; nav.innerHTML = ""; return; }
  const s = SYSTEMS[r.sys], current = s.tabOf(r.name);
  nav.hidden = false;
  // Brand, system switcher and account only show in the desktop sidebar.
  const sw = Object.values(SYSTEMS).map(x => `<a class="${x.id === s.id ? "on" : ""}" href="#${x.id}/${x.tabs[0].id}">${esc(x.name)}</a>`).join("");
  nav.innerHTML = `<a class="side-only side-brand" href="#inicio">${LOGO}<b>MoedaVerde</b></a>
    <div class="side-only side-switch" aria-label="Sistema">${sw}</div>
    <div class="side-only side-label">${esc(s.tagline)}</div>` +
    s.tabs.map(t => `<a class="tab" href="#${s.id}/${t.id}"${t.id === current ? ` aria-current="page"` : ""}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${t.icon}</svg>${esc(t.label)}</a>`).join("") +
    `<div class="side-only side-foot">${session ? `<span>${esc(session.user.email)}</span><button class="linkbtn" data-logout>Sair</button>` :
      `<span>Sem login</span>`}</div>`;
}

async function render() {
  const token = ++renderToken;
  timers.forEach(clearInterval); timers = [];
  const r = route(), screen = $("screen");
  const paint = html => { if (token === renderToken) { screen.innerHTML = html; } };
  document.body.dataset.system = r.sys ?? "home";
  renderTabbar(r);
  if (!r.sys) return paint(launcherScreen());
  const s = SYSTEMS[r.sys];
  const isPublic = s.tabs.find(t => t.id === s.tabOf(r.name))?.public;
  if (!session && !isPublic) { paint(loginScreen()); return; }
  localStorage.setItem("mv_last_system", r.sys);
  await s.render(r.name, r.arg, makeCtx(r.sys), paint);
}

document.addEventListener("click", async e => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.logout !== undefined) { await sb.auth.signOut(); location.hash = "#inicio"; return; }
  const r = route();
  if (r.sys) await SYSTEMS[r.sys].onClick(t, makeCtx(r.sys), html => { $("screen").innerHTML = html; });
});
document.addEventListener("change", async e => {
  const r = route();
  if (r.sys) await SYSTEMS[r.sys].onChange(e.target, makeCtx(r.sys));
});
document.addEventListener("submit", async e => {
  const form = e.target;
  e.preventDefault();
  if (form.id === "loginForm") {
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    if (error) $("screen").innerHTML = loginScreen("E-mail ou senha incorretos.");
    return;
  }
  const r = route();
  if (r.sys && SYSTEMS[r.sys].onSubmit) await SYSTEMS[r.sys].onSubmit(form, makeCtx(r.sys));
});

window.addEventListener("hashchange", render);
let started = false;
// supabase-js runs this callback while it holds its auth lock. Any Supabase
// call awaited inside it waits for that same lock and the app freezes on
// "Carregando…" (this froze the app for every logged-in user). So the
// callback only records the session and schedules the work outside the lock.
sb.auth.onAuthStateChange((_event, s) => {
  const changed = Boolean(s) !== Boolean(session);
  session = s;
  if (!changed || !started) return;
  setTimeout(async () => {
    await Promise.all(Object.values(SYSTEMS).map(x => x.sessionChanged(makeCtx(x.id)).catch(() => {})));
    render();
  }, 0);
});
const { data } = await sb.auth.getSession();
session = data?.session ?? null;
started = true;
window.__mvReady = true;
render();
// Ranking and followed wallets load in the background, then the screen refreshes.
Promise.all(Object.values(SYSTEMS).map(x => x.init(makeCtx(x.id)).catch(() => {}))).then(() => render());
