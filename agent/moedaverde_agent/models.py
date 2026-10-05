from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

@dataclass(slots=True)
class PlatformHealth:
    connected: bool = False
    demo_confirmed: bool = False
    expiry_minutes: int | None = None
    balance: float | None = None
    current_symbol: str | None = None
    buy_ready: bool = False
    sell_ready: bool = False
    asset_switch_ready: bool = False
    search_ready: bool = False
    message: str = "Aguardando"
    details: dict[str, Any] | None = None

    @property
    def operational_count(self) -> int:
        checks = [
            self.connected,
            self.demo_confirmed,
            self.expiry_minutes == 5,
            self.balance is not None,
            bool(self.current_symbol),
            self.buy_ready,
            self.sell_ready,
            self.asset_switch_ready and self.search_ready,
        ]
        return sum(bool(x) for x in checks)

    def to_dict(self) -> dict:
        return asdict(self)
