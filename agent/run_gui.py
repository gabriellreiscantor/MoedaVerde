from __future__ import annotations

import asyncio
import ctypes
import json
import os
import queue
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path
import tkinter as tk
from tkinter import filedialog, messagebox

from moedaverde_agent import __version__
from moedaverde_agent.cloud import CloudBridge
from moedaverde_agent.config import Config
from moedaverde_agent.main import Agent
from moedaverde_agent.logo_data import LOGO_PNG_BASE64
from moedaverde_agent.updater import (
    UpdateManager,
    UpdateManifest,
    bootstrap_managed_install,
    managed_executable_path,
    updater_self_test,
)

HEZILEX_URL = "https://app.hezilex.com/traderoom"
SITE_URL = "https://moedaverde.vercel.app/web/"

BG = "#07100B"
PANEL = "#0C1710"
PANEL_2 = "#101F16"
BORDER = "#1F3A29"
TEXT = "#F2F7F3"
MUTED = "#8FA397"
GREEN = "#40E67A"
GREEN_DARK = "#123D22"
WARN = "#E6B94A"
RED = "#E45D68"
EM_DASH = chr(0x2014)

_INSTANCE_HANDLE = None


class AsyncWorker:
    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self) -> None:
        asyncio.set_event_loop(self.loop)
        self.loop.run_forever()

    def submit(self, coro):
        return asyncio.run_coroutine_threadsafe(coro, self.loop)

    def close(self) -> None:
        try:
            self.loop.call_soon_threadsafe(self.loop.stop)
        except Exception:
            pass


class MoedaVerdeApp:
    def __init__(
        self,
        root: tk.Tk,
        *,
        managed_start: bool = False,
        updated_from: str | None = None,
        rollback_from: str | None = None,
    ) -> None:
        self.root = root
        self.cfg = Config()
        self.worker = AsyncWorker()
        self.events: queue.Queue = queue.Queue()
        self.agent_future = None
        self.identity_future = None
        self.doctor_future = None
        self.update_future = None
        self.download_future = None
        self.last_diag: dict | None = None
        self.install_id = ""
        self.bridge_token = ""
        self.claimed = False
        self.closing = False
        self.applying_update = False
        self.guided_start_pending = False
        self.last_health: dict = {}
        self.last_operational_count = 0
        self.armed = False
        self.open_trade: dict | None = None
        self.update_manifest: UpdateManifest | None = None
        self.update_package: Path | None = None
        self.updated_from = updated_from
        self.rollback_from = rollback_from

        self.root.title("MoedaVerde")
        self.root.geometry("1120x850")
        self.root.minsize(980, 760)
        self.root.configure(bg=BG)
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)
        self.logo_image = tk.PhotoImage(data=LOGO_PNG_BASE64)
        self.logo_small = self.logo_image.subsample(2, 2)
        try:
            self.root.iconphoto(True, self.logo_image)
        except Exception:
            pass

        self._build_ui()
        self._set_agent_state("PARADO", MUTED)
        self._set_bridge_state("CARREGANDO", WARN)
        self._set_update_state("AUTO UPDATE ON", GREEN)
        self._refresh_steps()
        self._drain_events()

        if managed_start:
            self.log(f"MoedaVerde instalado em {managed_executable_path()}.")
        if updated_from:
            self.log(f"Atualização concluída: v{updated_from} → v{__version__}.")
        if rollback_from:
            self.log(f"Rollback de segurança concluído após falha ao iniciar v{rollback_from}.")

        self.root.after(180, self.refresh_identity)
        self.root.after(2200, lambda: self.check_updates(auto=True))
        self.root.after(12000, self._periodic_identity)
        self.root.after(30 * 60 * 1000, self._periodic_update)

    def _build_ui(self) -> None:
        shell = tk.Frame(self.root, bg=BG)
        shell.pack(fill="both", expand=True, padx=24, pady=20)

        header = tk.Frame(shell, bg=BG)
        header.pack(fill="x")
        brand = tk.Frame(header, bg=BG)
        brand.pack(side="left", anchor="nw")
        tk.Label(brand, image=self.logo_small, bg=BG, bd=0).pack(side="left", padx=(0, 12), pady=(0, 2))
        brand_text = tk.Frame(brand, bg=BG)
        brand_text.pack(side="left", anchor="n")
        tk.Label(brand_text, text="MOEDAVERDE", bg=BG, fg=GREEN, font=("Segoe UI Semibold", 10)).pack(anchor="w")
        tk.Label(brand_text, text="Central local", bg=BG, fg=TEXT, font=("Segoe UI Semibold", 25)).pack(anchor="w", pady=(2, 0))
        tk.Label(
            brand_text,
            text=f"Instalação guiada + Agent + atualização automática  •  v{__version__}",
            bg=BG,
            fg=MUTED,
            font=("Segoe UI", 10),
        ).pack(anchor="w", pady=(3, 0))

        badge_row = tk.Frame(header, bg=BG)
        badge_row.place(relx=1.0, rely=0.08, anchor="ne")
        self.update_badge = tk.Label(badge_row, text="AUTO UPDATE ON", padx=12, pady=7, bg=PANEL_2, fg=GREEN, font=("Segoe UI Semibold", 9))
        self.update_badge.pack(side="right")
        self.agent_badge = tk.Label(badge_row, text="PARADO", padx=12, pady=7, bg=PANEL_2, fg=MUTED, font=("Segoe UI Semibold", 9))
        self.agent_badge.pack(side="right", padx=(0, 8))
        self.bridge_badge = tk.Label(badge_row, text="CARREGANDO", padx=12, pady=7, bg=PANEL_2, fg=WARN, font=("Segoe UI Semibold", 9))
        self.bridge_badge.pack(side="right", padx=(0, 8))

        guide = self._card(shell)
        guide.pack(fill="x", pady=(20, 12))
        guide_head = tk.Frame(guide, bg=PANEL)
        guide_head.pack(fill="x", padx=18, pady=(15, 10))
        left = tk.Frame(guide_head, bg=PANEL)
        left.pack(side="left")
        tk.Label(left, text="PASSO A PASSO", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w")
        tk.Label(left, text="Deixe tudo verde e depois inicie o Agent", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 16)).pack(anchor="w", pady=(3, 0))
        self.start_all_btn = self._button(guide_head, "INICIAR TUDO", self.start_everything, primary=True, width=17)
        self.start_all_btn.pack(side="right")

        steps = tk.Frame(guide, bg=PANEL)
        steps.pack(fill="x", padx=18, pady=(0, 16))
        self.step_state = {}
        self.step_buttons = {}

        step_defs = [
            ("browser", "1", "Abrir Hezilex", "Navegador dedicado via CDP", "Abrir", self.open_hezilex),
            ("demo", "2", "Confirmar DEMO + 5 min", "Teste completo 8/8", "Verificar", self.run_doctor),
            ("pair", "3", "Vincular este PC", "Site/Supabase reconhece o Agent", "Abrir site", lambda: webbrowser.open(SITE_URL)),
            ("agent", "4", "Iniciar Agent", "Sync contínuo com o cérebro", "Iniciar", self.start_agent),
        ]
        for col, (key, num, title, desc, btn_text, command) in enumerate(step_defs):
            steps.grid_columnconfigure(col, weight=1)
            box = tk.Frame(steps, bg=PANEL_2, highlightbackground=BORDER, highlightthickness=1)
            box.grid(row=0, column=col, sticky="nsew", padx=(0 if col == 0 else 6, 0))
            top = tk.Frame(box, bg=PANEL_2)
            top.pack(fill="x", padx=12, pady=(11, 4))
            tk.Label(top, text=num, width=2, bg=GREEN_DARK, fg=GREEN, font=("Segoe UI Semibold", 9), pady=3).pack(side="left")
            state = tk.Label(top, text="PENDENTE", bg=PANEL_2, fg=MUTED, font=("Segoe UI Semibold", 8))
            state.pack(side="right")
            tk.Label(box, text=title, bg=PANEL_2, fg=TEXT, font=("Segoe UI Semibold", 10)).pack(anchor="w", padx=12)
            tk.Label(box, text=desc, bg=PANEL_2, fg=MUTED, font=("Segoe UI", 8), wraplength=220, justify="left").pack(anchor="w", padx=12, pady=(3, 9))
            btn = self._button(box, btn_text, command, width=12)
            btn.pack(anchor="w", padx=12, pady=(0, 11))
            self.step_state[key] = state
            self.step_buttons[key] = btn

        status_wrap = tk.Frame(shell, bg=BG)
        status_wrap.pack(fill="x")
        self.status_vars = {}
        cards = [
            ("hezilex", "Hezilex"),
            ("account", "Conta"),
            ("expiry", "Expiração"),
            ("balance", "Saldo"),
            ("symbol", "Ativo"),
            ("calibration", "Calibração"),
            ("execution", "Execução"),
        ]
        for col, (key, title) in enumerate(cards):
            status_wrap.grid_columnconfigure(col, weight=1)
            card = tk.Frame(status_wrap, bg=PANEL, highlightbackground=BORDER, highlightthickness=1)
            card.grid(row=0, column=col, sticky="nsew", padx=(0 if col == 0 else 5, 0))
            tk.Label(card, text=title.upper(), bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 8)).pack(anchor="w", padx=10, pady=(10, 3))
            var = tk.StringVar(value=EM_DASH)
            tk.Label(card, textvariable=var, bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 10)).pack(anchor="w", padx=10, pady=(0, 10))
            self.status_vars[key] = var

        update_card = self._card(shell)
        update_card.pack(fill="x", pady=(12, 0))
        update_inner = tk.Frame(update_card, bg=PANEL)
        update_inner.pack(fill="x", padx=18, pady=13)
        update_copy = tk.Frame(update_inner, bg=PANEL)
        update_copy.pack(side="left", fill="x", expand=True)
        tk.Label(update_copy, text="ATUALIZAÇÕES AUTOMÁTICAS", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 8)).pack(anchor="w")
        self.update_text = tk.StringVar(value=f"v{__version__} instalada · verificando atualizações automaticamente")
        tk.Label(update_copy, textvariable=self.update_text, bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 10)).pack(anchor="w", pady=(3, 0))
        self.update_detail = tk.StringVar(value="Download verificado por SHA-256. Atualização nunca é aplicada durante operação aberta.")
        tk.Label(update_copy, textvariable=self.update_detail, bg=PANEL, fg=MUTED, font=("Segoe UI", 8)).pack(anchor="w", pady=(2, 0))
        self.apply_update_btn = self._button(update_inner, "REINICIAR E ATUALIZAR", self.apply_update, primary=True, width=21)
        self.apply_update_btn.pack(side="right")
        self.apply_update_btn.configure(state="disabled")
        self.check_update_btn = self._button(update_inner, "Verificar agora", lambda: self.check_updates(auto=False), width=15)
        self.check_update_btn.pack(side="right", padx=(0, 8))

        lower = tk.Frame(shell, bg=BG)
        lower.pack(fill="both", expand=True, pady=(12, 0))
        lower.grid_columnconfigure(0, weight=1)
        lower.grid_columnconfigure(1, weight=1)
        lower.grid_rowconfigure(0, weight=1)

        pair = self._card(lower)
        pair.grid(row=0, column=0, sticky="nsew", padx=(0, 6))
        tk.Label(pair, text="VÍNCULO", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=18, pady=(15, 4))
        tk.Label(pair, text="Identidade deste computador", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 14)).pack(anchor="w", padx=18)
        self.pair_state = tk.Label(pair, text="Carregando…", bg=PANEL, fg=WARN, font=("Segoe UI Semibold", 10))
        self.pair_state.pack(anchor="w", padx=18, pady=(5, 10))

        tk.Label(pair, text="ID da instalação", bg=PANEL, fg=MUTED, font=("Segoe UI", 8)).pack(anchor="w", padx=18)
        self.id_var = tk.StringVar(value=EM_DASH)
        id_entry = tk.Entry(pair, textvariable=self.id_var, state="readonly", readonlybackground=PANEL_2, fg=TEXT, relief="flat", font=("Consolas", 8))
        id_entry.pack(fill="x", padx=18, pady=(4, 9), ipady=7)

        tk.Label(pair, text="Código de pareamento", bg=PANEL, fg=MUTED, font=("Segoe UI", 8)).pack(anchor="w", padx=18)
        self.code_var = tk.StringVar(value="••••••••••••••••••••••••")
        code_entry = tk.Entry(pair, textvariable=self.code_var, state="readonly", readonlybackground=PANEL_2, fg=TEXT, relief="flat", font=("Consolas", 8))
        code_entry.pack(fill="x", padx=18, pady=(4, 9), ipady=7)

        copy_row = tk.Frame(pair, bg=PANEL)
        copy_row.pack(fill="x", padx=18, pady=(1, 10))
        self._button(copy_row, "Copiar ID", self.copy_id, width=10).pack(side="left")
        self._button(copy_row, "Copiar código", self.copy_code, width=12).pack(side="left", padx=(7, 0))
        self._button(copy_row, "Copiar ambos", self.copy_both, width=11).pack(side="left", padx=(7, 0))
        self._button(copy_row, "Abrir site", lambda: webbrowser.open(SITE_URL), width=10).pack(side="right")

        tk.Label(
            pair,
            text="Se já estiver VINCULADO ✓, não precisa fazer nada. O vínculo fica salvo fora do EXE e sobrevive às atualizações.",
            bg=PANEL,
            fg=MUTED,
            wraplength=470,
            justify="left",
            font=("Segoe UI", 8),
        ).pack(anchor="w", padx=18, pady=(0, 14))

        live = self._card(lower)
        live.grid(row=0, column=1, sticky="nsew", padx=(6, 0))
        tk.Label(live, text="ATIVIDADE", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=18, pady=(15, 4))
        tk.Label(live, text="Status ao vivo", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 14)).pack(anchor="w", padx=18)

        self.log_box = tk.Text(
            live,
            bg=PANEL_2,
            fg=TEXT,
            insertbackground=TEXT,
            relief="flat",
            wrap="word",
            height=12,
            font=("Consolas", 8),
            padx=10,
            pady=10,
        )
        self.log_box.pack(fill="both", expand=True, padx=18, pady=(10, 7))
        self.log_box.configure(state="disabled")

        diag_row = tk.Frame(live, bg=PANEL)
        diag_row.pack(fill="x", padx=18, pady=(0, 14))
        self.copy_diag_btn = self._button(diag_row, "Copiar diagnóstico", self.copy_diagnostic, width=15)
        self.copy_diag_btn.pack(side="left")
        self.save_diag_btn = self._button(diag_row, "Salvar TXT", self.save_diagnostic, width=10)
        self.save_diag_btn.pack(side="left", padx=(7, 0))
        self.stop_btn = self._button(diag_row, "Parar Agent", self.stop_agent, width=12, danger=True)
        self.stop_btn.pack(side="right")

        foot = tk.Frame(shell, bg=BG)
        foot.pack(fill="x", pady=(9, 0))
        tk.Label(
            foot,
            text="Execução automática: somente Conta DEMO + 5 minutos. Conta real continua bloqueada.",
            bg=BG,
            fg=MUTED,
            font=("Segoe UI", 8),
        ).pack(side="left")
        tk.Label(foot, text="Site/Supabase = cérebro  •  Agent = olhos e mãos", bg=BG, fg=MUTED, font=("Segoe UI", 8)).pack(side="right")

    def _card(self, parent):
        return tk.Frame(parent, bg=PANEL, highlightbackground=BORDER, highlightthickness=1)

    def _button(self, parent, text, command, *, primary=False, danger=False, width=14):
        bg = GREEN_DARK if primary else ("#35161A" if danger else PANEL_2)
        fg = GREEN if primary else (RED if danger else TEXT)
        active_bg = "#194D2C" if primary else ("#4A2026" if danger else "#17291D")
        return tk.Button(
            parent,
            text=text,
            command=command,
            width=width,
            bg=bg,
            fg=fg,
            activebackground=active_bg,
            activeforeground=fg,
            disabledforeground="#56665C",
            relief="flat",
            bd=0,
            cursor="hand2",
            font=("Segoe UI Semibold", 8),
            padx=7,
            pady=8,
        )

    def _set_agent_state(self, text: str, color: str) -> None:
        self.agent_badge.configure(text=text, fg=color, bg=PANEL_2)

    def _set_bridge_state(self, text: str, color: str) -> None:
        self.bridge_badge.configure(text=text, fg=color, bg=PANEL_2)

    def _set_update_state(self, text: str, color: str) -> None:
        self.update_badge.configure(text=text, fg=color, bg=PANEL_2)

    def _step(self, key: str, text: str, color: str) -> None:
        label = self.step_state.get(key)
        if label:
            label.configure(text=text, fg=color)

    def _refresh_steps(self) -> None:
        browser_ok = bool(self.last_health.get("connected")) or bool(self._cdp_targets())
        demo_ok = (
            bool(self.last_health.get("demo_confirmed"))
            and self.last_health.get("expiry_minutes") == 5
            and self.last_operational_count == 8
        )
        agent_running = bool(self.agent_future and not self.agent_future.done())

        self._step("browser", "OK ✓" if browser_ok else "PENDENTE", GREEN if browser_ok else MUTED)
        self._step("demo", "8/8 ✓" if demo_ok else "PENDENTE", GREEN if demo_ok else MUTED)
        self._step("pair", "VINCULADO ✓" if self.claimed else "PENDENTE", GREEN if self.claimed else WARN)
        self._step("agent", "RODANDO ✓" if agent_running else "PARADO", GREEN if agent_running else MUTED)

        self.step_buttons["agent"].configure(state="normal" if self.claimed else "disabled")
        self.start_all_btn.configure(state="normal")

    def log(self, message: str) -> None:
        stamp = time.strftime("%H:%M:%S")
        self.log_box.configure(state="normal")
        self.log_box.insert("end", f"[{stamp}] {message}\n")
        self.log_box.see("end")
        self.log_box.configure(state="disabled")

    def _future_done(self, future, event_name: str) -> None:
        try:
            value = future.result()
            self.events.put((event_name, value))
        except asyncio.CancelledError:
            self.events.put((event_name, None))
        except Exception as exc:
            self.events.put(("error", f"{event_name}: {exc}"))

    def refresh_identity(self) -> None:
        if self.closing:
            return
        if self.identity_future and not self.identity_future.done():
            return
        self.identity_future = self.worker.submit(self._identity_task())
        self.identity_future.add_done_callback(lambda f: self._future_done(f, "identity"))

    async def _identity_task(self) -> dict:
        bridge = CloudBridge(self.cfg)
        try:
            data = await bridge.register()
            return {
                "install_id": bridge.install_id,
                "bridge_token": bridge.token,
                "claimed": bool(data.get("claimed")),
            }
        finally:
            await bridge.close()

    def _periodic_identity(self) -> None:
        if self.closing:
            return
        self.refresh_identity()
        self.root.after(12000, self._periodic_identity)

    def _periodic_update(self) -> None:
        if self.closing:
            return
        self.check_updates(auto=True)
        self.root.after(30 * 60 * 1000, self._periodic_update)

    def copy_id(self) -> None:
        if not self.install_id:
            return
        self._copy(self.install_id)
        self.log("ID da instalação copiado.")

    def copy_code(self) -> None:
        if not self.bridge_token:
            return
        self._copy(self.bridge_token)
        self.log("Código de pareamento copiado.")

    def copy_both(self) -> None:
        if not self.install_id or not self.bridge_token:
            return
        self._copy(f"ID: {self.install_id}\nCODIGO: {self.bridge_token}")
        self.log("ID + código copiados.")

    def _copy(self, text: str) -> None:
        self.root.clipboard_clear()
        self.root.clipboard_append(text)
        self.root.update_idletasks()

    def _find_browser(self) -> tuple[str, str] | None:
        env = os.environ
        candidates = [
            ("Brave", Path(env.get("ProgramFiles", "")) / "BraveSoftware/Brave-Browser/Application/brave.exe"),
            ("Brave", Path(env.get("ProgramFiles(x86)", "")) / "BraveSoftware/Brave-Browser/Application/brave.exe"),
            ("Brave", Path(env.get("LOCALAPPDATA", "")) / "BraveSoftware/Brave-Browser/Application/brave.exe"),
            ("Chrome", Path(env.get("ProgramFiles", "")) / "Google/Chrome/Application/chrome.exe"),
            ("Chrome", Path(env.get("ProgramFiles(x86)", "")) / "Google/Chrome/Application/chrome.exe"),
            ("Chrome", Path(env.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe"),
            ("Edge", Path(env.get("ProgramFiles(x86)", "")) / "Microsoft/Edge/Application/msedge.exe"),
            ("Edge", Path(env.get("ProgramFiles", "")) / "Microsoft/Edge/Application/msedge.exe"),
        ]
        for name, path in candidates:
            if str(path) and path.exists():
                return name, str(path)
        return None

    def _cdp_targets(self) -> list[dict]:
        try:
            with urllib.request.urlopen(self.cfg.cdp_url.rstrip("/") + "/json", timeout=0.7) as response:
                return json.loads(response.read().decode("utf-8"))
        except Exception:
            return []

    def _browser_task(self) -> dict:
        existing = self._cdp_targets()
        if existing:
            if not any("hezilex.com" in str(x.get("url", "")) for x in existing):
                try:
                    encoded = urllib.parse.quote(HEZILEX_URL, safe=":/?=&")
                    req = urllib.request.Request(self.cfg.cdp_url.rstrip("/") + "/json/new?" + encoded, method="PUT")
                    urllib.request.urlopen(req, timeout=1).read()
                except Exception:
                    pass
            return {"ok": True, "message": "Navegador MoedaVerde já estava aberto."}

        found = self._find_browser()
        if not found:
            raise RuntimeError("Não encontrei Brave, Chrome nem Edge neste computador.")

        name, exe = found
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or str(Path.home())
        profile = Path(base) / "MoedaVerde" / "BrowserProfile"
        profile.mkdir(parents=True, exist_ok=True)

        subprocess.Popen([
            exe,
            "--remote-debugging-port=9222",
            f"--user-data-dir={profile}",
            "--new-window",
            HEZILEX_URL,
        ])
        return {"ok": True, "message": f"{name} dedicado aberto para o MoedaVerde."}

    def open_hezilex(self) -> None:
        self.log("Abrindo a Hezilex no navegador dedicado…")
        threading.Thread(target=self._browser_thread, daemon=True).start()

    def _browser_thread(self) -> None:
        try:
            result = self._browser_task()
            self.events.put(("browser", result))
        except Exception as exc:
            self.events.put(("error", f"Navegador: {exc}"))

    def start_everything(self) -> None:
        self.guided_start_pending = True
        self.log("Modo guiado iniciado: abrindo Hezilex → verificando 8/8 → vínculo → Agent.")
        self.open_hezilex()
        self.root.after(1500, self.run_doctor)

    def start_agent(self) -> None:
        if not self.claimed:
            self.log("Antes de iniciar o Agent, vincule este PC no site.")
            messagebox.showwarning("MoedaVerde", "Este computador ainda não está vinculado.\n\nPasso 3: abra o site, vá em Conexão e vincule o ID + código.")
            return
        if self.agent_future and not self.agent_future.done():
            self.log("Agent já está em execução.")
            return
        self._set_agent_state("INICIANDO", WARN)
        self.log("Iniciando Agent e sync contínuo…")
        self.agent_future = self.worker.submit(self._agent_task())
        self.agent_future.add_done_callback(lambda f: self._future_done(f, "agent_done"))
        self._refresh_steps()

    async def _agent_task(self):
        agent = Agent(self.cfg)
        try:
            await agent.run(status_callback=lambda payload: self.events.put(("live", payload)))
        finally:
            await agent.close()

    def stop_agent(self) -> None:
        if self.agent_future and not self.agent_future.done():
            self.log("Parando Agent…")
            self.agent_future.cancel()
            self._set_agent_state("PARANDO", WARN)
        else:
            self._set_agent_state("PARADO", MUTED)
            self.log("Agent já estava parado.")
        self._refresh_steps()

    def run_doctor(self) -> None:
        if self.doctor_future and not self.doctor_future.done():
            return
        self.step_buttons["demo"].configure(state="disabled")
        self.log("Verificando Hezilex, Conta DEMO, 5 min e calibração 8/8…")
        self.doctor_future = self.worker.submit(self._doctor_task())
        self.doctor_future.add_done_callback(lambda f: self._future_done(f, "doctor"))

    async def _doctor_task(self) -> dict:
        agent = Agent(self.cfg)
        try:
            return await agent.doctor()
        finally:
            await agent.close()

    def copy_diagnostic(self) -> None:
        if not self.last_diag:
            self.log("Ainda não há diagnóstico para copiar.")
            return
        self._copy(json.dumps(self.last_diag, ensure_ascii=False, indent=2))
        self.log("Diagnóstico copiado.")

    def save_diagnostic(self) -> None:
        if not self.last_diag:
            self.log("Ainda não há diagnóstico para salvar.")
            return
        path = filedialog.asksaveasfilename(
            title="Salvar diagnóstico",
            defaultextension=".txt",
            filetypes=[("Arquivo de texto", "*.txt"), ("JSON", "*.json")],
            initialfile="diagnostico_moedaverde.txt",
        )
        if not path:
            return
        Path(path).write_text(json.dumps(self.last_diag, ensure_ascii=False, indent=2), encoding="utf-8")
        self.log(f"Diagnóstico salvo em {path}")

    def _apply_health(self, health: dict, operational_count: int | None = None) -> None:
        self.last_health = dict(health or {})
        connected = bool(health.get("connected"))
        demo = bool(health.get("demo_confirmed"))
        expiry = health.get("expiry_minutes")
        balance = health.get("balance")
        symbol = health.get("current_symbol")
        count = operational_count if operational_count is not None else 0
        self.last_operational_count = count

        self.status_vars["hezilex"].set("ONLINE ✓" if connected else "OFFLINE")
        self.status_vars["account"].set("DEMO ✓" if demo else "NÃO CONF.")
        self.status_vars["expiry"].set("5 min ✓" if expiry == 5 else EM_DASH)
        self.status_vars["balance"].set(
            f"R$ {float(balance):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
            if balance is not None else EM_DASH
        )
        self.status_vars["symbol"].set(str(symbol or EM_DASH).upper())
        self.status_vars["calibration"].set(f"{count}/8")
        self.status_vars["execution"].set("ARMADO" if self.armed else "PARADO")

        if self.agent_future and not self.agent_future.done():
            self._set_agent_state("AGENT RODANDO", GREEN if count == 8 else WARN)
        elif connected and count == 8:
            self._set_agent_state("8/8 PRONTO", GREEN)
        elif connected:
            self._set_agent_state(f"{count}/8", WARN)
        else:
            self._set_agent_state("PARADO", MUTED)
        self._refresh_steps()

    def check_updates(self, *, auto: bool) -> None:
        if self.closing:
            return
        if self.update_future and not self.update_future.done():
            return
        if self.download_future and not self.download_future.done():
            return
        if not auto:
            self.log("Verificando atualização…")
        self.check_update_btn.configure(state="disabled")
        self.update_future = self.worker.submit(self._update_check_task())
        self.update_future.add_done_callback(lambda f: self._future_done(f, "update_check"))

    async def _update_check_task(self) -> dict:
        manager = UpdateManager(self.cfg, __version__)
        return await manager.check()

    def _start_update_download(self, manifest: UpdateManifest) -> None:
        if self.download_future and not self.download_future.done():
            return
        self.update_manifest = manifest
        self.apply_update_btn.configure(state="disabled")
        self.update_text.set(f"Nova versão v{manifest.version} encontrada · baixando automaticamente")
        self.update_detail.set("Verificando integridade SHA-256 durante o download.")
        self._set_update_state("BAIXANDO", WARN)
        manager = UpdateManager(self.cfg, __version__)

        def progress(done: int, total: int | None) -> None:
            self.events.put(("update_progress", {"done": done, "total": total}))

        self.download_future = self.worker.submit(manager.download(manifest, progress=progress))
        self.download_future.add_done_callback(lambda f: self._future_done(f, "update_ready"))

    def apply_update(self) -> None:
        if not self.update_manifest or not self.update_package:
            return
        if self.open_trade:
            messagebox.showwarning("MoedaVerde", "Há uma operação DEMO aberta.\n\nA atualização ficará pronta, mas só pode ser aplicada depois do resultado.")
            return
        if self.armed:
            messagebox.showwarning("MoedaVerde", "O Agent está ARMADO.\n\nDesarme no site antes de atualizar.")
            return

        if self.agent_future and not self.agent_future.done():
            self.stop_agent()
            self.log("Aguardando o Agent encerrar para aplicar a atualização…")
            self.root.after(1000, self.apply_update)
            return

        try:
            manager = UpdateManager(self.cfg, __version__)
            manager.schedule_apply(self.update_package, self.update_manifest)
        except Exception as exc:
            self.log(f"ERRO • Atualização: {exc}")
            messagebox.showerror("MoedaVerde", f"Não foi possível preparar a atualização.\n\n{exc}")
            return

        self.applying_update = True
        self.log(f"Atualização v{self.update_manifest.version} verificada. Reiniciando o MoedaVerde…")
        self._set_update_state("REINICIANDO", WARN)
        self.root.after(250, self.on_close)

    def _drain_events(self) -> None:
        try:
            while True:
                kind, payload = self.events.get_nowait()

                if kind == "identity":
                    self.install_id = payload.get("install_id") or ""
                    self.bridge_token = payload.get("bridge_token") or ""
                    self.claimed = bool(payload.get("claimed"))
                    self.id_var.set(self.install_id or EM_DASH)
                    self.code_var.set("••••••••••••••••••••••••" if self.bridge_token else EM_DASH)
                    if self.claimed:
                        self.pair_state.configure(text="VINCULADO ✓", fg=GREEN)
                        self._set_bridge_state("VINCULADO", GREEN)
                    else:
                        self.pair_state.configure(text="AGUARDANDO VÍNCULO", fg=WARN)
                        self._set_bridge_state("AGUARDANDO VÍNCULO", WARN)
                    self._refresh_steps()

                elif kind == "browser":
                    self.log(payload.get("message", "Navegador aberto."))
                    self._refresh_steps()

                elif kind == "live":
                    if payload.get("error"):
                        self.log("Agent: " + str(payload["error"]))
                    else:
                        self.claimed = bool(payload.get("claimed"))
                        self.armed = bool(payload.get("armed"))
                        self.open_trade = payload.get("open_trade") or None
                        self._set_bridge_state("VINCULADO" if self.claimed else "AGUARDANDO VÍNCULO", GREEN if self.claimed else WARN)
                        health = payload.get("health") or {}
                        count = int(payload.get("operational_count") or 0)
                        self._apply_health(health, count)
                        state = "ARMADO" if self.armed else "PARADO"
                        trade = " • OPERAÇÃO ABERTA" if self.open_trade else ""
                        self.log(
                            f"Sync OK • {count}/8 • {health.get('current_symbol') or 'sem ativo'} • "
                            f"{'DEMO' if health.get('demo_confirmed') else 'conta?'} • "
                            f"{health.get('expiry_minutes') or EM_DASH} min • {state}{trade}"
                        )

                elif kind == "doctor":
                    self.step_buttons["demo"].configure(state="normal")
                    if payload is None:
                        continue
                    self.last_diag = payload
                    health = payload.get("health") or {}
                    count = int(payload.get("operational_count") or 0)
                    self._apply_health(health, count)
                    self.log(f"Diagnóstico concluído: {count}/8.")

                    if self.guided_start_pending:
                        self.guided_start_pending = False
                        if count < 8 or not health.get("demo_confirmed") or health.get("expiry_minutes") != 5:
                            self.log("PASSO 2 pendente: na Hezilex selecione Conta Demo e expiração de 5 minutos, depois clique Verificar.")
                            messagebox.showwarning(
                                "Passo 2 · Hezilex",
                                "Ainda não está 8/8.\n\nNa Hezilex:\n1. entre na Conta Demo;\n2. deixe a expiração em 5 minutos;\n3. volte aqui e clique em Verificar.",
                            )
                        elif not self.claimed:
                            self.log("PASSO 3 pendente: vincule este computador no site. O ID e o código já estão prontos abaixo.")
                            messagebox.showinfo(
                                "Passo 3 · Vincular",
                                "Hezilex está 8/8. Agora falta apenas vincular este PC.\n\nClique em Abrir site, vá em Conexão e use o ID + código mostrados no aplicativo.",
                            )
                        else:
                            self.start_agent()
                    elif count == 8:
                        messagebox.showinfo("MoedaVerde", "Hezilex operacional: 8/8 ✓")
                    else:
                        messagebox.showwarning("MoedaVerde", f"Diagnóstico: {count}/8.\nVeja os cards acima para identificar o que falta.")

                elif kind == "agent_done":
                    if not self.closing:
                        self._set_agent_state("PARADO", MUTED)
                        self.log("Agent encerrado.")
                        self._refresh_steps()

                elif kind == "update_check":
                    self.check_update_btn.configure(state="normal")
                    if not payload:
                        continue
                    manifest = payload.get("manifest")
                    if payload.get("available") and manifest:
                        self.log(f"Atualização disponível: v{__version__} → v{manifest.version}.")
                        self._start_update_download(manifest)
                    else:
                        self.update_text.set(f"v{__version__} instalada · você está na versão mais recente")
                        self.update_detail.set("Atualizações automáticas ativas. Nova versão será baixada e verificada em segundo plano.")
                        self._set_update_state("ATUALIZADO ✓", GREEN)

                elif kind == "update_progress":
                    done = int(payload.get("done") or 0)
                    total = payload.get("total")
                    if total:
                        pct = max(0, min(100, int(done / int(total) * 100)))
                        self.update_text.set(f"Baixando atualização… {pct}%")
                    else:
                        self.update_text.set(f"Baixando atualização… {done / 1024 / 1024:.1f} MB")

                elif kind == "update_ready":
                    if payload is None:
                        continue
                    self.update_package = Path(payload)
                    if self.update_manifest:
                        self.update_text.set(f"v{self.update_manifest.version} pronta e verificada")
                        if self.open_trade:
                            self.update_detail.set("Aguardando a operação DEMO encerrar para permitir o reinício.")
                        elif self.armed:
                            self.update_detail.set("Desarme o Agent no site para liberar o reinício.")
                        else:
                            self.update_detail.set("Clique em REINICIAR E ATUALIZAR. Seu vínculo e configurações serão preservados.")
                        self.apply_update_btn.configure(state="normal")
                        self._set_update_state("UPDATE PRONTO", GREEN)
                        self.log(f"Atualização v{self.update_manifest.version} baixada e SHA-256 verificado.")

                elif kind == "error":
                    self.step_buttons["demo"].configure(state="normal")
                    self.check_update_btn.configure(state="normal")
                    text = str(payload)
                    if text.startswith("update_check:") or text.startswith("update_ready:"):
                        self._set_update_state("UPDATE OFFLINE", WARN)
                        self.update_text.set(f"v{__version__} instalada · não foi possível verificar agora")
                        self.update_detail.set("O Agent continua funcionando normalmente. Uma nova tentativa será feita automaticamente.")
                        self.log("Atualização: " + text.split(":", 1)[-1].strip())
                    else:
                        self.log("ERRO • " + text)
                        if not self.closing:
                            messagebox.showerror("MoedaVerde", text)
        except queue.Empty:
            pass

        if not self.closing:
            self.root.after(160, self._drain_events)

    def on_close(self) -> None:
        if self.closing:
            return
        self.closing = True
        try:
            if self.agent_future and not self.agent_future.done():
                self.agent_future.cancel()
        except Exception:
            pass
        self.worker.close()
        self.root.destroy()


def _arg_value(flag: str) -> str | None:
    if flag not in sys.argv:
        return None
    idx = sys.argv.index(flag)
    if idx + 1 >= len(sys.argv):
        return None
    return sys.argv[idx + 1]


def _acquire_single_instance() -> bool:
    global _INSTANCE_HANDLE
    if os.name != "nt":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.CreateMutexW(None, False, "Local\\MoedaVerdeDesktop")
        if not handle:
            return True
        _INSTANCE_HANDLE = handle
        already = kernel32.GetLastError() == 183
        if already:
            ctypes.windll.user32.MessageBoxW(None, "O MoedaVerde já está aberto.", "MoedaVerde", 0x40)
            return False
    except Exception:
        return True
    return True


def run() -> None:
    if not _acquire_single_instance():
        return
    root = tk.Tk()
    app = MoedaVerdeApp(
        root,
        managed_start="--managed-start" in sys.argv,
        updated_from=_arg_value("--updated-from"),
        rollback_from=_arg_value("--rollback-from"),
    )
    root.update_idletasks()

    marker = _arg_value("--post-update")
    if marker:
        try:
            Path(marker).write_text(f"GUI OK v{__version__}", encoding="utf-8")
        except Exception:
            pass

    root.mainloop()


def self_test(marker_path: str) -> None:
    root = tk.Tk()
    root.withdraw()
    app = MoedaVerdeApp(root)
    root.update_idletasks()
    Path(marker_path).write_text("GUI CARREGOU OK", encoding="utf-8")
    app.closing = True
    try:
        if app.agent_future and not app.agent_future.done():
            app.agent_future.cancel()
    except Exception:
        pass
    app.worker.close()
    root.destroy()


def self_test_updater(marker_path: str) -> None:
    updater_self_test()
    Path(marker_path).write_text("UPDATER OK", encoding="utf-8")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        idx = sys.argv.index("--self-test")
        if idx + 1 >= len(sys.argv):
            raise SystemExit(2)
        self_test(sys.argv[idx + 1])
    elif "--self-test-updater" in sys.argv:
        idx = sys.argv.index("--self-test-updater")
        if idx + 1 >= len(sys.argv):
            raise SystemExit(2)
        self_test_updater(sys.argv[idx + 1])
    else:
        if bootstrap_managed_install(sys.argv[1:]):
            raise SystemExit(0)
        run()
