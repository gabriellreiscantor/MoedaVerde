from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import datetime, timezone

from . import __version__
from .adapters import HezilexAdapter
from .browser import BrowserSession
from .cloud import CloudBridge
from .config import Config
from .kronos_runtime import KronosRuntime

class Agent:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.browser = BrowserSession(cfg.cdp_url)
        self.adapter = HezilexAdapter(self.browser)
        self.cloud = CloudBridge(cfg)
        self.kronos = KronosRuntime()
        self.background_tasks: dict[str, asyncio.Task] = {}
        cached = self.cloud.cached_calibration()
        if cached:
            self.adapter.set_selectors(cached.get("selectors") or {})
        self.armed = False
        self.available: list[str] = []
        self.open_trade: dict | None = None

    async def close(self) -> None:
        for task in list(self.background_tasks.values()):
            if not task.done():
                task.cancel()
        await self.browser.close()
        await self.cloud.close()

    async def doctor(self) -> dict:
        health = await self.adapter.health()
        cloud_info = {"claimed": False, "calibration_revision": None}
        try:
            await self.cloud.register()
            data = await self.cloud.sync(
                health,
                armed=False,
                available_symbols=[],
                open_trade=None,
            )
            calibration = data.get("calibration") or self.cloud.cached_calibration()
            if calibration:
                self.adapter.set_selectors(calibration.get("selectors") or {})
                health = await self.adapter.health()
            cloud_info = {
                "claimed": bool(data.get("claimed")),
                "calibration_revision": (calibration or {}).get("revision") if calibration else None,
            }
        except Exception as exc:
            cloud_info = {"claimed": False, "calibration_revision": None, "error": str(exc)}

        asset_probe = await self.adapter.probe_asset_controls() if health.connected else {
            "ok": False,
            "button": False,
            "search": False,
            "message": "Hezilex não conectada.",
        }
        raw_core = await self.adapter.debug_core_readings() if health.connected else {}
        return {
            "agent_version": __version__,
            "cdp_url": self.cfg.cdp_url,
            "cloud": cloud_info,
            "health": health.to_dict(),
            "raw_core": raw_core,
            "expiry_debug": await self.adapter.debug_expiry_candidates() if health.connected else {},
            "asset_probe": asset_probe,
            "kronos": self.kronos.status(),
            "operational_count": health.operational_count if asset_probe.get("ok") else min(7, health.operational_count),
        }

    async def process_command(self, cmd: dict) -> None:
        command_id = cmd.get("id")
        kind = cmd.get("command_type")
        try:
            if kind == "START_DEMO":
                health = await self.adapter.health()
                if not health.demo_confirmed:
                    raise RuntimeError("Conta DEMO não confirmada.")
                if health.expiry_minutes != 5:
                    raise RuntimeError("Expiração 5 min não confirmada.")
                self.armed = True
            elif kind == "STOP_DEMO":
                self.armed = False
            elif kind == "SCAN_NOW":
                await self.adapter.health()
            elif kind == "SWITCH_ASSET":
                symbol = str(cmd.get("symbol") or "").strip()
                if not symbol:
                    raise RuntimeError("Ativo não informado.")
                health = await self.adapter.health()
                if not health.demo_confirmed:
                    raise RuntimeError("Conta DEMO não confirmada.")
                if health.expiry_minutes != 5:
                    raise RuntimeError("Expiração 5 min não confirmada.")
                if not await self.adapter.select_asset(symbol):
                    raise RuntimeError(f"Não consegui selecionar {symbol}.")
                health2 = await self.adapter.health()
                if not health2.demo_confirmed or health2.expiry_minutes != 5:
                    raise RuntimeError("Proteção DEMO/5m falhou após trocar o ativo.")
            elif kind == "PREPARE_DEMO_TRADE":
                if not self.armed:
                    raise RuntimeError("Agent DEMO não está armado.")
                if self.open_trade:
                    raise RuntimeError("Já existe uma operação DEMO aberta.")
                result = await self.adapter.execute_demo(
                    str(cmd.get("symbol") or ""),
                    str(cmd.get("direction") or ""),
                    cmd.get("payload") or {},
                )
                now = datetime.now(timezone.utc)
                expiry_seconds = int(cmd.get("expiry_seconds") or 300)
                self.open_trade = {
                    "id": command_id,
                    "symbol": cmd.get("symbol"),
                    "direction": cmd.get("direction"),
                    "beforeBalance": result.get("balanceBefore"),
                    "openedAt": now.isoformat(),
                    "expirySeconds": expiry_seconds,
                }
                try:
                    await self.cloud.demo_open(
                        command_id=str(command_id),
                        symbol=str(cmd.get("symbol") or ""),
                        direction=str(cmd.get("direction") or ""),
                        before_balance=float(result.get("balanceBefore")),
                        opened_at=now.isoformat(),
                        expiry_seconds=expiry_seconds,
                    )
                except Exception as persist_exc:
                    await self.cloud.telemetry(
                        "demo_trade",
                        "persist_open",
                        False,
                        str(persist_exc),
                        {"command_id": command_id},
                    )
            else:
                raise RuntimeError(f"Comando não suportado: {kind}")

            if command_id:
                await self.cloud.complete(command_id, True)
            await self.cloud.telemetry(
                "agent_command",
                kind,
                True,
                "Comando executado",
                {"command_id": command_id},
            )
        except Exception as exc:
            if command_id:
                await self.cloud.complete(command_id, False, str(exc))
            await self.cloud.telemetry(
                "agent_command",
                kind,
                False,
                str(exc),
                {"command_id": command_id},
            )

    async def process_background_command(self, cmd: dict) -> None:
        command_id = str(cmd.get("id") or "")
        kind = str(cmd.get("command_type") or "")
        try:
            if kind == "INSTALL_KRONOS":
                status = await self.kronos.install_async()
                if command_id:
                    await self.cloud.complete(command_id, True)
                await self.cloud.telemetry(
                    "kronos_runtime",
                    "install",
                    True,
                    "Kronos Small pronto em Shadow Mode.",
                    {
                        "command_id": command_id,
                        "model_id": status.get("model_id"),
                        "model_revision": status.get("model_revision"),
                        "shadow_only": True,
                    },
                )
                return

            if kind == "KRONOS_PREDICT":
                payload = cmd.get("payload") or {}
                if payload.get("source") != "kronos_shadow" or payload.get("shadow_only") is not True:
                    raise RuntimeError("Job Kronos inválido: somente Shadow Mode é aceito.")
                if not self.kronos.status().get("ready"):
                    raise RuntimeError("Kronos ainda não está preparado neste computador.")
                result = await self.kronos.predict_async(payload)
                await self.cloud.kronos_result(command_id=command_id, result=result)
                if command_id:
                    await self.cloud.complete(command_id, True)
                await self.cloud.telemetry(
                    "kronos_prediction",
                    "shadow",
                    True,
                    f"{cmd.get('symbol') or payload.get('symbol') or 'ativo'} {result.get('direction') or '—'}",
                    {
                        "command_id": command_id,
                        "symbol": cmd.get("symbol") or payload.get("symbol"),
                        "direction": result.get("direction"),
                        "confidence": result.get("confidence"),
                        "vote_ratio": result.get("vote_ratio"),
                        "final_return": result.get("final_return"),
                        "shadow_only": True,
                    },
                )
                return

            raise RuntimeError(f"Comando de background não suportado: {kind}")
        except Exception as exc:
            if command_id:
                await self.cloud.complete(command_id, False, str(exc))
            await self.cloud.telemetry(
                "kronos_runtime" if kind == "INSTALL_KRONOS" else "kronos_prediction",
                "install" if kind == "INSTALL_KRONOS" else "shadow",
                False,
                str(exc),
                {"command_id": command_id, "shadow_only": True},
            )
        finally:
            if command_id:
                self.background_tasks.pop(command_id, None)

    async def refresh_available(self) -> None:
        symbols = list((self.cloud.settings or {}).get("symbols") or [])
        if not symbols:
            return
        try:
            self.available = await self.adapter.list_assets(symbols)
        except Exception as exc:
            await self.cloud.telemetry("agent_assets", "discover", False, str(exc), {})

    async def run(self, status_callback=None) -> None:
        if not status_callback:
            print(f"MoedaVerde Agent v{__version__}")
            print(self.cloud.pairing_info())
            print("Execução automática: SOMENTE DEMO")
            print()

        await self.cloud.register()
        last_assets_refresh = 0.0

        while True:
            try:
                health = await self.adapter.health()
                now = asyncio.get_running_loop().time()
                if now - last_assets_refresh > 300 and self.cloud.settings:
                    await self.refresh_available()
                    last_assets_refresh = now

                data = await self.cloud.sync(
                    health,
                    armed=self.armed,
                    available_symbols=self.available,
                    open_trade=self.open_trade,
                    kronos_status=self.kronos.status(),
                )

                settlement = data.get("settlement") or {}
                settled_trade = settlement.get("trade") or {}
                if settlement.get("settled") and self.open_trade:
                    settled_id = str(settled_trade.get("commandId") or "")
                    current_id = str(self.open_trade.get("id") or "")
                    if not settled_id or settled_id == current_id:
                        await self.cloud.telemetry(
                            "demo_trade",
                            "settled",
                            True,
                            f"Resultado: {settlement.get('result') or 'UNKNOWN'}",
                            {
                                "command_id": current_id,
                                "result": settlement.get("result"),
                                "pnl": settled_trade.get("pnl"),
                            },
                        )
                        self.open_trade = None

                calibration = data.get("calibration")
                if calibration:
                    self.adapter.set_selectors(calibration.get("selectors") or {})

                state = "VINCULADO" if data.get("claimed") else "AGUARDANDO VÍNCULO"
                if status_callback:
                    try:
                        status_callback({
                            "claimed": bool(data.get("claimed")),
                            "health": health.to_dict(),
                            "operational_count": health.operational_count,
                            "armed": self.armed,
                            "available_symbols": list(self.available),
                            "open_trade": self.open_trade,
                            "settlement": settlement,
                            "kronos": self.kronos.status(),
                        })
                    except Exception:
                        pass
                if not status_callback:
                    print(
                        f"\r[{state}] "
                        f"Hezilex={'OK' if health.connected else 'OFF'} | "
                        f"DEMO={'OK' if health.demo_confirmed else '—'} | "
                        f"5m={'OK' if health.expiry_minutes == 5 else '—'} | "
                        f"{health.current_symbol or 'sem ativo'} | "
                        f"{health.operational_count}/8 | "
                        f"{'ARMADO' if self.armed else 'PARADO'}",
                        end="",
                        flush=True,
                    )

                for cmd in data.get("commands") or []:
                    kind = str(cmd.get("command_type") or "")
                    if kind in {"INSTALL_KRONOS", "KRONOS_PREDICT"}:
                        command_id = str(cmd.get("id") or "")
                        current = self.background_tasks.get(command_id)
                        if not current or current.done():
                            self.background_tasks[command_id] = asyncio.create_task(self.process_background_command(cmd))
                    else:
                        await self.process_command(cmd)

            except KeyboardInterrupt:
                raise
            except Exception as exc:
                if status_callback:
                    try:
                        status_callback({"error": str(exc), "claimed": self.cloud.claimed})
                    except Exception:
                        pass
                if not status_callback:
                    print(f"\n[ERRO] {exc}")
                await self.cloud.telemetry("agent_loop", "sync", False, str(exc), {})

            await asyncio.sleep(max(1.5, self.cfg.sync_seconds))

async def _cmd_init(cfg: Config) -> None:
    bridge = CloudBridge(cfg)
    try:
        data = await bridge.register()
        print("MoedaVerde Agent criado.")
        print(bridge.pairing_info())
        print("Status:", "VINCULADO" if data.get("claimed") else "AINDA NÃO VINCULADO")
        print("\nNo site: Conexão → Vincular extensão/agent → cole o ID e o código acima.")
    finally:
        await bridge.close()

async def _cmd_doctor(cfg: Config) -> None:
    agent = Agent(cfg)
    try:
        print(json.dumps(await agent.doctor(), ensure_ascii=False, indent=2))
    finally:
        await agent.close()

async def _cmd_run(cfg: Config) -> None:
    agent = Agent(cfg)
    try:
        await agent.run()
    finally:
        await agent.close()

def cli() -> None:
    parser = argparse.ArgumentParser(prog="MoedaVerde Agent")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init", help="Gera identidade e mostra os dados de pareamento.")
    sub.add_parser("doctor", help="Testa a conexão local com a Hezilex.")
    sub.add_parser("run", help="Inicia o Agent.")
    args = parser.parse_args()
    cfg = Config()

    try:
        if args.command == "init":
            asyncio.run(_cmd_init(cfg))
        elif args.command == "doctor":
            asyncio.run(_cmd_doctor(cfg))
        elif args.command == "run":
            asyncio.run(_cmd_run(cfg))
    except KeyboardInterrupt:
        print("\nAgent encerrado.")
    except Exception as exc:
        print(f"ERRO: {exc}", file=sys.stderr)
        sys.exit(1)
