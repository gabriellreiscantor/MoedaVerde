from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_SUPABASE_URL = "https://orobapuvftxknyxtouks.supabase.co"
DEFAULT_PUBLISHABLE_KEY = "sb_publishable_Z6czo8zBCg5-Dw0lvD1Uvg_UHw5AM0r"

def state_dir() -> Path:
    base = os.getenv("APPDATA") or os.getenv("LOCALAPPDATA") or str(Path.home())
    p = Path(base) / "MoedaVerde"
    p.mkdir(parents=True, exist_ok=True)
    return p

@dataclass(slots=True)
class Config:
    supabase_url: str = os.getenv("MV_SUPABASE_URL", DEFAULT_SUPABASE_URL)
    publishable_key: str = os.getenv("MV_SUPABASE_PUBLISHABLE_KEY", DEFAULT_PUBLISHABLE_KEY)
    bridge_url: str = os.getenv(
        "MV_BRIDGE_URL",
        f"{os.getenv('MV_SUPABASE_URL', DEFAULT_SUPABASE_URL)}/functions/v1/mv-extension-bridge",
    )
    cdp_url: str = os.getenv("MV_CDP_URL", "http://127.0.0.1:9222")
    platform: str = os.getenv("MV_PLATFORM", "hezilex")
    sync_seconds: float = float(os.getenv("MV_SYNC_SECONDS", "3"))
    demo_only: bool = True
    state_path: Path = state_dir() / "agent.json"

    def read_state(self) -> dict:
        if not self.state_path.exists():
            return {}
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def write_state(self, state: dict) -> None:
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.state_path)
