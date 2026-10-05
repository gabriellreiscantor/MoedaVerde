from __future__ import annotations

import asyncio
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
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.cfg = Config()
        self.worker = AsyncWorker()
        self.events: queue.Queue = queue.Queue()
        self.agent_future = None
        self.identity_future = None
        self.last_diag: dict | None = None
        self.install_id = ""
        self.bridge_token = ""
        self.claimed = False
        self.closing = False

        self.root.title("MoedaVerde")
        self.root.geometry("980x720")
        self.root.minsize(900, 650)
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
        self._drain_events()
        self.root.after(150, self.refresh_identity)
        self.root.after(12000, self._periodic_identity)

    def _build_ui(self) -> None:
        shell = tk.Frame(self.root, bg=BG)
        shell.pack(fill="both", expand=True, padx=24, pady=22)

        header = tk.Frame(shell, bg=BG)
        header.pack(fill="x")
        brand = tk.Frame(header, bg=BG)
        brand.pack(side="left", anchor="nw")
        tk.Label(brand, image=self.logo_small, bg=BG, bd=0).pack(side="left", padx=(0, 12), pady=(0, 2))
        brand_text = tk.Frame(brand, bg=BG)
        brand_text.pack(side="left", anchor="n")
        tk.Label(brand_text, text="MOEDAVERDE", bg=BG, fg=GREEN, font=("Segoe UI Semibold", 10)).pack(anchor="w")
        tk.Label(brand_text, text="Agent local", bg=BG, fg=TEXT, font=("Segoe UI Semibold", 25)).pack(anchor="w", pady=(2, 0))
        tk.Label(
            brand_text,
            text=f"Um \u00fanico aplicativo para Hezilex + v\u00ednculo + teste + Agent  \u2022  v{__version__}",
            bg=BG,
            fg=MUTED,
            font=("Segoe UI", 10),
        ).pack(anchor="w", pady=(3, 0))

        badge_row = tk.Frame(header, bg=BG)
        badge_row.place(relx=1.0, rely=0.08, anchor="ne")
        self.agent_badge = tk.Label(badge_row, text="PARADO", padx=12, pady=7, bg=PANEL_2, fg=MUTED, font=("Segoe UI Semibold", 9))
        self.agent_badge.pack(side="right")
        self.bridge_badge = tk.Label(badge_row, text="CARREGANDO", padx=12, pady=7, bg=PANEL_2, fg=WARN, font=("Segoe UI Semibold", 9))
        self.bridge_badge.pack(side="right", padx=(0, 8))

        actions = self._card(shell)
        actions.pack(fill="x", pady=(22, 14))
        tk.Label(actions, text="INICIAR", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=18, pady=(16, 4))
        tk.Label(actions, text="Controle principal", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 16)).pack(anchor="w", padx=18)

        btns = tk.Frame(actions, bg=PANEL)
        btns.pack(fill="x", padx=18, pady=16)
        self.start_btn = self._button(btns, "INICIAR MOEDAVERDE", self.start_everything, primary=True, width=23)
        self.start_btn.pack(side="left")
        self.open_btn = self._button(btns, "Abrir Hezilex", self.open_hezilex, width=16)
        self.open_btn.pack(side="left", padx=(10, 0))
        self.test_btn = self._button(btns, "Testar 8/8", self.run_doctor, width=14)
        self.test_btn.pack(side="left", padx=(10, 0))
        self.stop_btn = self._button(btns, "Parar Agent", self.stop_agent, width=14, danger=True)
        self.stop_btn.pack(side="left", padx=(10, 0))
        self.site_btn = self._button(btns, "Abrir site", lambda: webbrowser.open(SITE_URL), width=12)
        self.site_btn.pack(side="right")

        status_wrap = tk.Frame(shell, bg=BG)
        status_wrap.pack(fill="x")
        self.status_vars = {}
        for col, (key, title) in enumerate([
            ("hezilex", "Hezilex"),
            ("account", "Conta"),
            ("expiry", "Expira\u00e7\u00e3o"),
            ("balance", "Saldo"),
            ("symbol", "Ativo"),
            ("calibration", "Calibra\u00e7\u00e3o"),
        ]):
            status_wrap.grid_columnconfigure(col, weight=1)
            card = tk.Frame(status_wrap, bg=PANEL, highlightbackground=BORDER, highlightthickness=1)
            card.grid(row=0, column=col, sticky="nsew", padx=(0 if col == 0 else 6, 0))
            tk.Label(card, text=title.upper(), bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=12, pady=(12, 4))
            var = tk.StringVar(value="\u2014")
            tk.Label(card, textvariable=var, bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 11)).pack(anchor="w", padx=12, pady=(0, 12))
            self.status_vars[key] = var

        lower = tk.Frame(shell, bg=BG)
        lower.pack(fill="both", expand=True, pady=(14, 0))
        lower.grid_columnconfigure(0, weight=1)
        lower.grid_columnconfigure(1, weight=1)
        lower.grid_rowconfigure(0, weight=1)

        pair = self._card(lower)
        pair.grid(row=0, column=0, sticky="nsew", padx=(0, 7))
        tk.Label(pair, text="V\u00cdNCULO", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=18, pady=(16, 4))
        tk.Label(pair, text="Identidade deste computador", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 15)).pack(anchor="w", padx=18)
        self.pair_state = tk.Label(pair, text="Carregando\u2026", bg=PANEL, fg=WARN, font=("Segoe UI Semibold", 10))
        self.pair_state.pack(anchor="w", padx=18, pady=(5, 12))

        tk.Label(pair, text="ID da instala\u00e7\u00e3o", bg=PANEL, fg=MUTED, font=("Segoe UI", 9)).pack(anchor="w", padx=18)
        self.id_var = tk.StringVar(value="\u2014")
        id_entry = tk.Entry(pair, textvariable=self.id_var, state="readonly", readonlybackground=PANEL_2, fg=TEXT, relief="flat", font=("Consolas", 9))
        id_entry.pack(fill="x", padx=18, pady=(4, 10), ipady=8)

        tk.Label(pair, text="C\u00f3digo de pareamento", bg=PANEL, fg=MUTED, font=("Segoe UI", 9)).pack(anchor="w", padx=18)
        self.code_var = tk.StringVar(value="\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022")
        code_entry = tk.Entry(pair, textvariable=self.code_var, state="readonly", readonlybackground=PANEL_2, fg=TEXT, relief="flat", font=("Consolas", 9))
        code_entry.pack(fill="x", padx=18, pady=(4, 10), ipady=8)

        copy_row = tk.Frame(pair, bg=PANEL)
        copy_row.pack(fill="x", padx=18, pady=(2, 12))
        self._button(copy_row, "Copiar ID", self.copy_id, width=11).pack(side="left")
        self._button(copy_row, "Copiar c\u00f3digo", self.copy_code, width=13).pack(side="left", padx=(8, 0))
        self._button(copy_row, "Copiar ambos", self.copy_both, width=12).pack(side="left", padx=(8, 0))

        tk.Label(
            pair,
            text="O c\u00f3digo fica somente neste PC. Use-o no site apenas para vincular esta instala\u00e7\u00e3o.",
            bg=PANEL,
            fg=MUTED,
            wraplength=390,
            justify="left",
            font=("Segoe UI", 9),
        ).pack(anchor="w", padx=18, pady=(0, 16))

        live = self._card(lower)
        live.grid(row=0, column=1, sticky="nsew", padx=(7, 0))
        tk.Label(live, text="ATIVIDADE", bg=PANEL, fg=MUTED, font=("Segoe UI Semibold", 9)).pack(anchor="w", padx=18, pady=(16, 4))
        tk.Label(live, text="Status ao vivo", bg=PANEL, fg=TEXT, font=("Segoe UI Semibold", 15)).pack(anchor="w", padx=18)

        self.log_box = tk.Text(
            live,
            bg=PANEL_2,
            fg=TEXT,
            insertbackground=TEXT,
            relief="flat",
            wrap="word",
            height=14,
            font=("Consolas", 9),
            padx=10,
            pady=10,
        )
        self.log_box.pack(fill="both", expand=True, padx=18, pady=(12, 8))
        self.log_box.configure(state="disabled")

        diag_row = tk.Frame(live, bg=PANEL)
        diag_row.pack(fill="x", padx=18, pady=(0, 16))
        self.copy_diag_btn = self._button(diag_row, "Copiar diagn\u00f3stico", self.copy_diagnostic, width=16)
        self.copy_diag_btn.pack(side="left")
        self.save_diag_btn = self._button(diag_row, "Salvar TXT", self.save_diagnostic, width=11)
        self.save_diag_btn.pack(side="left", padx=(8, 0))

        foot = tk.Frame(shell, bg=BG)
        foot.pack(fill="x", pady=(10, 0))
        tk.Label(
            foot,
            text="Execu\u00e7\u00e3o autom\u00e1tica protegida: somente Conta DEMO + expira\u00e7\u00e3o de 5 minutos.",
            bg=BG,
            fg=MUTED,
            font=("Segoe UI", 9),
        ).pack(side="left")
        tk.Label(foot, text="Site/Supabase = c\u00e9rebro  \u2022  Agent = olhos e m\u00e3os", bg=BG, fg=MUTED, font=("Segoe UI", 9)).pack(side="right")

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
            relief="flat",
            bd=0,
            cursor="hand2",
            font=("Segoe UI Semibold", 9),
            padx=8,
            pady=9,
        )

    def _set_agent_state(self, text: str, color: str) -> None:
        self.agent_badge.configure(text=text, fg=color, bg=PANEL_2)

    def _set_bridge_state(self, text: str, color: str) -> None:
        self.bridge_badge.configure(text=text, fg=color, bg=PANEL_2)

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

    def copy_id(self) -> None:
        if not self.install_id:
            return
        self._copy(self.install_id)
        self.log("ID da instala\u00e7\u00e3o copiado.")

    def copy_code(self) -> None:
        if not self.bridge_token:
            return
        self._copy(self.bridge_token)
        self.log("C\u00f3digo de pareamento copiado.")

    def copy_both(self) -> None:
        if not self.install_id or not self.bridge_token:
            return
        self._copy(f"ID: {self.install_id}\nCODIGO: {self.bridge_token}")
        self.log("ID + c\u00f3digo copiados.")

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
            return {"ok": True, "message": "Navegador MoedaVerde j\u00e1 estava aberto."}

        found = self._find_browser()
        if not found:
            raise RuntimeError("N\u00e3o encontrei Brave, Chrome nem Edge neste computador.")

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
        self.log("Abrindo a Hezilex no navegador dedicado\u2026")
        threading.Thread(target=self._browser_thread, daemon=True).start()

    def _browser_thread(self) -> None:
        try:
            result = self._browser_task()
            self.events.put(("browser", result))
        except Exception as exc:
            self.events.put(("error", f"Navegador: {exc}"))

    def start_everything(self) -> None:
        self.open_hezilex()
        self.root.after(900, self.start_agent)

    def start_agent(self) -> None:
        if self.agent_future and not self.agent_future.done():
            self.log("Agent j\u00e1 est\u00e1 em execu\u00e7\u00e3o.")
            return
        self._set_agent_state("INICIANDO", WARN)
        self.log("Iniciando Agent e sync cont\u00ednuo\u2026")
        self.agent_future = self.worker.submit(self._agent_task())
        self.agent_future.add_done_callback(lambda f: self._future_done(f, "agent_done"))

    async def _agent_task(self):
        agent = Agent(self.cfg)
        try:
            await agent.run(status_callback=lambda payload: self.events.put(("live", payload)))
        finally:
            await agent.close()

    def stop_agent(self) -> None:
        if self.agent_future and not self.agent_future.done():
            self.log("Parando Agent\u2026")
            self.agent_future.cancel()
            self._set_agent_state("PARANDO", WARN)
        else:
            self._set_agent_state("PARADO", MUTED)
            self.log("Agent j\u00e1 estava parado.")

    def run_doctor(self) -> None:
        self.test_btn.configure(state="disabled")
        self.log("Executando diagn\u00f3stico completo\u2026")
        fut = self.worker.submit(self._doctor_task())
        fut.add_done_callback(lambda f: self._future_done(f, "doctor"))

    async def _doctor_task(self) -> dict:
        agent = Agent(self.cfg)
        try:
            return await agent.doctor()
        finally:
            await agent.close()

    def copy_diagnostic(self) -> None:
        if not self.last_diag:
            self.log("Ainda n\u00e3o h\u00e1 diagn\u00f3stico para copiar.")
            return
        self._copy(json.dumps(self.last_diag, ensure_ascii=False, indent=2))
        self.log("Diagn\u00f3stico copiado.")

    def save_diagnostic(self) -> None:
        if not self.last_diag:
            self.log("Ainda n\u00e3o h\u00e1 diagn\u00f3stico para salvar.")
            return
        path = filedialog.asksaveasfilename(
            title="Salvar diagn\u00f3stico",
            defaultextension=".txt",
            filetypes=[("Arquivo de texto", "*.txt"), ("JSON", "*.json")],
            initialfile="diagnostico_moedaverde.txt",
        )
        if not path:
            return
        Path(path).write_text(json.dumps(self.last_diag, ensure_ascii=False, indent=2), encoding="utf-8")
        self.log(f"Diagn\u00f3stico salvo em {path}")

    def _apply_health(self, health: dict, operational_count: int | None = None) -> None:
        connected = bool(health.get("connected"))
        demo = bool(health.get("demo_confirmed"))
        expiry = health.get("expiry_minutes")
        balance = health.get("balance")
        symbol = health.get("current_symbol")
        count = operational_count if operational_count is not None else 0

        self.status_vars["hezilex"].set("ONLINE" if connected else "OFFLINE")
        self.status_vars["account"].set("DEMO \u2713" if demo else "N\u00c3O CONFIRMADA")
        self.status_vars["expiry"].set("5 min \u2713" if expiry == 5 else "\u2014")
        self.status_vars["balance"].set(
            f"R$ {float(balance):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
            if balance is not None else "\u2014"
        )
        self.status_vars["symbol"].set(str(symbol or "\u2014").upper())
        self.status_vars["calibration"].set(f"{count}/8")

        if connected and demo and expiry == 5 and count == 8:
            self._set_agent_state("8/8 ONLINE", GREEN)
        elif connected:
            self._set_agent_state(f"{count}/8", WARN)

    def _drain_events(self) -> None:
        try:
            while True:
                kind, payload = self.events.get_nowait()
                if kind == "identity":
                    self.install_id = payload.get("install_id") or ""
                    self.bridge_token = payload.get("bridge_token") or ""
                    self.claimed = bool(payload.get("claimed"))
                    self.id_var.set(self.install_id or "\u2014")
                    self.code_var.set("\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" if self.bridge_token else "\u2014")
                    if self.claimed:
                        self.pair_state.configure(text="VINCULADO \u2713", fg=GREEN)
                        self._set_bridge_state("VINCULADO", GREEN)
                    else:
                        self.pair_state.configure(text="AGUARDANDO V\u00cdNCULO", fg=WARN)
                        self._set_bridge_state("AGUARDANDO V\u00cdNCULO", WARN)

                elif kind == "browser":
                    self.log(payload.get("message", "Navegador aberto."))

                elif kind == "live":
                    if payload.get("error"):
                        self.log("Agent: " + str(payload["error"]))
                    else:
                        claimed = bool(payload.get("claimed"))
                        self.claimed = claimed
                        self._set_bridge_state("VINCULADO" if claimed else "AGUARDANDO V\u00cdNCULO", GREEN if claimed else WARN)
                        health = payload.get("health") or {}
                        count = int(payload.get("operational_count") or 0)
                        self._apply_health(health, count)
                        state = "ARMADO" if payload.get("armed") else "PARADO"
                        self.log(
                            f"Sync OK \u2022 {count}/8 \u2022 {health.get('current_symbol') or 'sem ativo'} \u2022 "
                            f"{'DEMO' if health.get('demo_confirmed') else 'conta?'} \u2022 "
                            f"{health.get('expiry_minutes') or EM_DASH} min \u2022 {state}"
                        )

                elif kind == "doctor":
                    self.test_btn.configure(state="normal")
                    self.last_diag = payload
                    health = payload.get("health") or {}
                    count = int(payload.get("operational_count") or 0)
                    self._apply_health(health, count)
                    self.log(f"Diagn\u00f3stico conclu\u00eddo: {count}/8.")
                    if count == 8:
                        messagebox.showinfo("MoedaVerde", "Diagn\u00f3stico conclu\u00eddo com sucesso: 8/8.")
                    else:
                        messagebox.showwarning("MoedaVerde", f"Diagn\u00f3stico conclu\u00eddo: {count}/8.\nVeja o status e copie o diagn\u00f3stico se precisar.")

                elif kind == "agent_done":
                    if not self.closing:
                        self._set_agent_state("PARADO", MUTED)
                        self.log("Agent encerrado.")

                elif kind == "error":
                    self.test_btn.configure(state="normal")
                    self.log("ERRO \u2022 " + str(payload))
                    if not self.closing:
                        messagebox.showerror("MoedaVerde", str(payload))
        except queue.Empty:
            pass
        if not self.closing:
            self.root.after(180, self._drain_events)

    def on_close(self) -> None:
        self.closing = True
        try:
            if self.agent_future and not self.agent_future.done():
                self.agent_future.cancel()
        except Exception:
            pass
        self.worker.close()
        self.root.destroy()


def run() -> None:
    root = tk.Tk()
    MoedaVerdeApp(root)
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


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        idx = sys.argv.index("--self-test")
        if idx + 1 >= len(sys.argv):
            raise SystemExit(2)
        self_test(sys.argv[idx + 1])
    else:
        run()
