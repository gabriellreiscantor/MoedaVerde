from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from ..models import PlatformHealth

class PlatformAdapter(ABC):
    @abstractmethod
    async def health(self) -> PlatformHealth:
        raise NotImplementedError

    @abstractmethod
    async def list_assets(self, symbols: list[str]) -> list[str]:
        raise NotImplementedError

    @abstractmethod
    async def select_asset(self, symbol: str) -> bool:
        raise NotImplementedError

    @abstractmethod
    async def execute_demo(self, symbol: str, direction: str, payload: dict[str, Any]) -> dict[str, Any]:
        raise NotImplementedError
