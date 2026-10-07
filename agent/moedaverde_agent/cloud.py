from __future__ import annotations

import base64
import secrets
import uuid
from typing import Any

import httpx

from . import __version__
from .config import Config
from .models import PlatformHealth

class CloudBridge:
    def __init__(self, config: Config):
        self.config = config
        self.state = config.read_state()
        self.install_id = self.state.get("install_id") or str(uuid.uuid4())
        self.token = self.state.get("bridge_token") or self._token()
        self.state.update({"install_id": self.install_id, "bridge_token": self.token})
        self.config.write_state(self.state)
        self.client = httpx.AsyncClient(timeout=12.0)
        self.claimed = False
        self.settings: dict[str, Any] | None = None

    @staticmethod
    def _token() -> str:
        return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")

    async def close(self) -> None:
        await self.client.aclose()

    async def call(self, action: str, **payload: Any) -> dict[str, Any]:
        body = {
            "action": action,
            "install_id": self.install_id,
            "bridge_token": self.token,
            "platform_key": self.config.platform,
            **payload,
        }
        response = await self.client.post(
            self.config.bridge_url,
            headers={"apikey": self.config.publishable_key, "Content-Type": "application/json"},
            json=body,
        )
        try:
            data = response.json()
        except Exception:
            data = {"error": response.text}
        if response.status_code >= 400 or data.get("error"):
            raise RuntimeError(data.get("error") or f"Bridge HTTP {response.status_code}")
        return data

    async def register(self) -> dict[str, Any]:
        data = await self.call("register")
        self.claimed = bool(data.get("claimed"))
        return data

    async def telemetry(self, event_type: str, step: str | None, ok: bool | None, message: str, details: dict | None = None) -> None:
        try:
            await self.call(
                "telemetry",
                event_type=event_type,
                step=step,
                ok=ok,
                message=message,
                details=details or {},
                extension_version=f"agent-{__version__}",
            )
        except Exception:
            pass

    async def sync(
        self,
        health: PlatformHealth,
        *,
        armed: bool,
        available_symbols: list[str],
        open_trade: dict | None = None,
    ) -> dict[str, Any]:
        data = await self.call(
            "sync",
            page_key="traderoom",
            calibration=None,
            status={
                "extension_version": f"agent-{__version__}",
                "running": armed,
                "api_connected": True,
                "supabase_connected": True,
                "is_demo": health.demo_confirmed,
                "expiry_minutes": health.expiry_minutes,
                "current_symbol": health.current_symbol,
                "balance": health.balance,
                "pending_predictions": 0,
                "resolved_predictions": 0,
                "synced_events": 0,
                "queue_size": 0,
                "last_message": health.message,
                "metadata": {
                    "platform_key": self.config.platform,
                    "page_key": "traderoom",
                    "client_type": "agent",
                    "agent_version": __version__,
                    "transport": "playwright_cdp",
                    "demo_only": True,
                    "calibrated": health.operational_count,
                    "availableSymbols": available_symbols,
                    "openTrade": open_trade,
                    "marketFeed": (health.details or {}).get("market_feed"),
                    "marketFeeds": (health.details or {}).get("market_feeds") or {},
                    "marketFeedSymbols": (health.details or {}).get("market_feed_symbols") or [],
                    "currentPrice": (health.details or {}).get("current_price"),
                    "priceSource": (health.details or {}).get("price_source"),
                },
            },
        )
        self.claimed = bool(data.get("claimed"))
        if data.get("settings"):
            self.settings = data["settings"]
        if data.get("calibration"):
            self.state["calibration"] = data["calibration"]
            self.config.write_state(self.state)
        return data

    async def complete(self, command_id: str, ok: bool, error: str | None = None) -> None:
        await self.call("complete", command_id=command_id, ok=ok, error=error)

    async def demo_open(
        self,
        *,
        command_id: str,
        symbol: str,
        direction: str,
        before_balance: float,
        opened_at: str,
        expiry_seconds: int,
    ) -> None:
        await self.call(
            "demo_open",
            command_id=command_id,
            symbol=symbol,
            direction=direction,
            before_balance=before_balance,
            opened_at=opened_at,
            expiry_seconds=expiry_seconds,
        )

    async def update_manifest(self, current_version: str, channel: str = "stable") -> dict[str, Any]:
        return await self.call(
            "update_manifest",
            current_version=current_version,
            channel=channel,
            update_platform="windows-x64",
        )

    def cached_calibration(self) -> dict[str, Any] | None:
        value = self.state.get("calibration")
        return value if isinstance(value, dict) else None

    def pairing_info(self) -> str:
        return f"ID da instalação: {self.install_id}\nCódigo de pareamento: {self.token}"
