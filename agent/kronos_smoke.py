from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from moedaverde_agent.kronos_runtime import (
    KRONOS_SOURCE_COMMIT,
    KRONOS_SOURCE_URL,
    WORKER_SOURCE,
)


def main() -> None:
    root = Path(".kronos-smoke").resolve()
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True)
    os.environ["HF_HOME"] = str(root / "hf-cache")

    worker = root / "mv_kronos_worker.py"
    worker.write_text(WORKER_SOURCE, encoding="utf-8")

    archive = root / "source.zip"
    urllib.request.urlretrieve(KRONOS_SOURCE_URL, archive)
    temp = root / "source-tmp"
    with zipfile.ZipFile(archive, "r") as bundle:
        bundle.extractall(temp)
    candidates = [p for p in temp.iterdir() if p.is_dir()]
    if len(candidates) != 1:
        raise RuntimeError("Unexpected Kronos source archive layout")
    shutil.move(str(candidates[0]), str(root / "source"))
    shutil.rmtree(temp)

    end = int(time.time() // 60 * 60 * 1000)
    rows = []
    base = 100.0
    for i in range(80):
        current = base + math.sin(i / 7) * 0.2
        following = base + math.sin((i + 1) / 7) * 0.2
        rows.append({
            "ts": end - (79 - i) * 60000,
            "o": current,
            "h": current + 0.08,
            "l": current - 0.08,
            "c": following,
        })

    payload_path = root / "input.json"
    payload_path.write_text(
        json.dumps({"candles": rows, "horizon_minutes": 5, "sample_paths": 1}),
        encoding="utf-8",
    )

    env = os.environ.copy()
    env["HF_HOME"] = str(root / "hf-cache")

    load = subprocess.run(
        [sys.executable, str(worker), "--self-test"],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        timeout=900,
        check=False,
    )
    if load.returncode != 0:
        raise RuntimeError("Kronos model load failed: " + (load.stderr or load.stdout)[-1200:])

    run = subprocess.run(
        [sys.executable, str(worker), "--input", str(payload_path)],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        timeout=300,
        check=False,
    )
    lines = [line for line in run.stdout.splitlines() if line.strip().startswith("{")]
    result = json.loads(lines[-1]) if lines else {"ok": False, "error": run.stderr[-1000:]}
    if run.returncode != 0 or result.get("ok") is not True:
        raise RuntimeError("Kronos inference failed: " + str(result.get("error")))
    if result.get("shadow_only") is not True:
        raise RuntimeError("Kronos must remain shadow-only")
    if result.get("direction") not in {"BUY", "SELL"}:
        raise RuntimeError("Invalid direction")
    if len(result.get("forecast_closes") or []) != 5:
        raise RuntimeError("Unexpected forecast horizon")

    print(
        "KRONOS SHADOW SMOKE OK",
        KRONOS_SOURCE_COMMIT[:10],
        result["direction"],
        round(float(result["confidence"]), 4),
    )


if __name__ == "__main__":
    main()
