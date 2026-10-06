from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

PYTHON_VERSION = "3.11.9"
PYTHON_URL = f"https://www.python.org/ftp/python/{PYTHON_VERSION}/python-{PYTHON_VERSION}-amd64.exe"
KRONOS_SOURCE_COMMIT = "67b630e67f6a18c9e9be918d9b4337c960db1e9a"
KRONOS_SOURCE_URL = f"https://github.com/shiyu-coder/Kronos/archive/{KRONOS_SOURCE_COMMIT}.zip"
MODEL_ID = "NeoQuasar/Kronos-small"
MODEL_REVISION = "901c26c1332695a2a8f243eb2f37243a37bea320"
TOKENIZER_ID = "NeoQuasar/Kronos-Tokenizer-base"
TOKENIZER_REVISION = "0e0117387f39004a9016484a186a908917e22426"
RUNTIME_VERSION = 1

PACKAGES = [
    "numpy==2.1.3",
    "pandas==2.2.2",
    "torch==2.5.1",
    "einops==0.8.1",
    "huggingface_hub==0.33.1",
    "tqdm==4.67.1",
    "safetensors==0.6.2",
]

WORKER_SOURCE = r'''from __future__ import annotations
import argparse
import json
import os
import random
import sys
from pathlib import Path

RUNTIME_ROOT = Path(__file__).resolve().parent
SOURCE_ROOT = RUNTIME_ROOT / "source"
if str(SOURCE_ROOT) not in sys.path:
    sys.path.insert(0, str(SOURCE_ROOT))

import numpy as np
import pandas as pd
import torch
from model import Kronos, KronosPredictor, KronosTokenizer

MODEL_ID = "NeoQuasar/Kronos-small"
MODEL_REVISION = "901c26c1332695a2a8f243eb2f37243a37bea320"
TOKENIZER_ID = "NeoQuasar/Kronos-Tokenizer-base"
TOKENIZER_REVISION = "0e0117387f39004a9016484a186a908917e22426"
MAX_CONTEXT = 512


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))


def load_predictor():
    os.environ.setdefault("HF_HOME", str(RUNTIME_ROOT / "hf_cache"))
    tokenizer = KronosTokenizer.from_pretrained(TOKENIZER_ID, revision=TOKENIZER_REVISION)
    model = Kronos.from_pretrained(MODEL_ID, revision=MODEL_REVISION)
    tokenizer.eval()
    model.eval()
    return KronosPredictor(model, tokenizer, device="cpu", max_context=MAX_CONTEXT)


def normalize_rows(rows):
    out = []
    for row in rows or []:
        try:
            ts = int(row.get("ts"))
            o = float(row.get("o"))
            h = float(row.get("h"))
            l = float(row.get("l"))
            c = float(row.get("c"))
        except Exception:
            continue
        if not all(np.isfinite(v) for v in (o, h, l, c)):
            continue
        out.append({"ts": ts, "open": o, "high": h, "low": l, "close": c})
    out.sort(key=lambda x: x["ts"])
    dedup = {x["ts"]: x for x in out}
    return list(dedup.values())


def predict(payload):
    rows = normalize_rows(payload.get("candles"))
    if len(rows) < 40:
        raise ValueError(f"historico_insuficiente:{len(rows)}")
    rows = rows[-MAX_CONTEXT:]
    horizon = max(1, min(30, int(payload.get("horizon_minutes") or 5)))
    sample_paths = max(1, min(5, int(payload.get("sample_paths") or 3)))

    frame = pd.DataFrame(rows)
    x_df = frame[["open", "high", "low", "close"]].reset_index(drop=True)
    x_timestamp = pd.Series(pd.to_datetime(frame["ts"], unit="ms", utc=True).dt.tz_convert(None))
    last_ts = x_timestamp.iloc[-1]
    y_timestamp = pd.Series(pd.date_range(start=last_ts + pd.Timedelta(minutes=1), periods=horizon, freq="min"))
    entry = float(frame["close"].iloc[-1])

    predictor = load_predictor()
    paths = []
    seeds = [17, 29, 43, 61, 79][:sample_paths]
    for seed in seeds:
        random.seed(seed)
        np.random.seed(seed)
        torch.manual_seed(seed)
        with torch.no_grad():
            pred_df = predictor.predict(
                df=x_df,
                x_timestamp=x_timestamp,
                y_timestamp=y_timestamp,
                pred_len=horizon,
                T=1.0,
                top_k=0,
                top_p=0.9,
                sample_count=1,
                verbose=False,
            )
        closes = [float(v) for v in pred_df["close"].tolist()]
        if len(closes) != horizon:
            raise RuntimeError("forecast_shape_invalido")
        paths.append(closes)

    finals = [p[-1] for p in paths]
    up = sum(1 for v in finals if v > entry)
    down = sum(1 for v in finals if v < entry)
    direction = "BUY" if up >= down else "SELL"
    directional_votes = up if direction == "BUY" else down
    vote_ratio = directional_votes / len(paths)
    confidence = min(0.85, 0.50 + max(0.0, vote_ratio - 0.5) * 0.70)

    matrix = np.array(paths, dtype=np.float64)
    mean_path = matrix.mean(axis=0)
    final_close = float(mean_path[-1])
    final_return = (final_close / entry - 1.0) if entry else 0.0
    path_min = float(matrix.min())
    path_max = float(matrix.max())

    return {
        "ok": True,
        "model_key": "kronos_small",
        "model_id": MODEL_ID,
        "model_revision": MODEL_REVISION,
        "tokenizer_revision": TOKENIZER_REVISION,
        "shadow_only": True,
        "direction": direction,
        "confidence": confidence,
        "vote_ratio": vote_ratio,
        "sample_paths": len(paths),
        "entry_price": entry,
        "final_close": final_close,
        "final_return": final_return,
        "path_min": path_min,
        "path_max": path_max,
        "forecast_closes": [float(x) for x in mean_path.tolist()],
        "horizon_minutes": horizon,
        "context_bars": len(rows),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--input")
    args = parser.parse_args()
    if args.self_test:
        load_predictor()
        emit({"ok": True, "loaded": True, "model_id": MODEL_ID, "model_revision": MODEL_REVISION})
        return
    if not args.input:
        raise SystemExit("--input obrigatorio")
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    emit(predict(payload))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit({"ok": False, "error": str(exc)})
        raise SystemExit(1)
'''


class KronosRuntime:
    def __init__(self) -> None:
        local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        self.root = Path(local) / "MoedaVerde" / "KronosRuntime"
        self.python_root = self.root / "python"
        self.venv_root = self.root / "venv"
        self.source_root = self.root / "source"
        self.cache_root = self.root / "hf_cache"
        self.worker_path = self.root / "mv_kronos_worker.py"
        self.state_path = self.root / "state.json"
        self.install_lock = self.root / ".installing"

    @property
    def venv_python(self) -> Path:
        return self.venv_root / "Scripts" / "python.exe"

    def _read_state(self) -> dict[str, Any]:
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _write_state(self, data: dict[str, Any]) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        temp = self.state_path.with_suffix(".tmp")
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(self.state_path)

    def status(self) -> dict[str, Any]:
        state = self._read_state()
        ready = (
            state.get("ready") is True
            and state.get("runtime_version") == RUNTIME_VERSION
            and self.venv_python.exists()
            and self.worker_path.exists()
            and (self.source_root / "model" / "kronos.py").exists()
        )
        return {
            "ready": ready,
            "installing": self.install_lock.exists(),
            "runtime_version": state.get("runtime_version"),
            "model_key": "kronos_small",
            "model_id": MODEL_ID,
            "model_revision": MODEL_REVISION,
            "source_commit": KRONOS_SOURCE_COMMIT,
            "device": "cpu",
            "shadow_only": True,
            "last_error": state.get("last_error"),
            "installed_at": state.get("installed_at"),
        }

    def _run(self, args: list[str], *, timeout: int = 900, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        return subprocess.run(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
            creationflags=creationflags,
            env=env,
        )

    def _python_ok(self, executable: str) -> bool:
        try:
            probe = self._run(
                [executable, "-c", "import sys; print(int(sys.version_info >= (3,10) and sys.version_info < (3,13)))"],
                timeout=10,
            )
            return probe.returncode == 0 and probe.stdout.strip().endswith("1")
        except Exception:
            return False

    def _find_python(self) -> str | None:
        candidates: list[str] = []
        managed = self.python_root / "python.exe"
        if managed.exists():
            candidates.append(str(managed))
        for name in ("python", "python3"):
            path = shutil.which(name)
            if path:
                candidates.append(path)
        local = Path(os.environ.get("LOCALAPPDATA") or "")
        for suffix in ("Python311", "Python312", "Python310"):
            path = local / "Programs" / "Python" / suffix / "python.exe"
            if path.exists():
                candidates.append(str(path))
        seen = set()
        for candidate in candidates:
            key = candidate.lower()
            if key in seen:
                continue
            seen.add(key)
            if self._python_ok(candidate):
                return candidate
        return None

    def _download(self, url: str, target: Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(url, headers={"User-Agent": "MoedaVerde-Kronos/1"})
        with urllib.request.urlopen(req, timeout=60) as response, target.open("wb") as out:
            shutil.copyfileobj(response, out)

    def _install_python(self) -> str:
        self.root.mkdir(parents=True, exist_ok=True)
        installer = self.root / f"python-{PYTHON_VERSION}-amd64.exe"
        if not installer.exists():
            self._download(PYTHON_URL, installer)
        self.python_root.mkdir(parents=True, exist_ok=True)
        result = self._run([
            str(installer),
            "/quiet",
            "InstallAllUsers=0",
            f"TargetDir={self.python_root}",
            "Include_pip=1",
            "Include_test=0",
            "Include_launcher=0",
            "AssociateFiles=0",
            "Shortcuts=0",
            "PrependPath=0",
        ], timeout=600)
        if result.returncode != 0 or not (self.python_root / "python.exe").exists():
            raise RuntimeError("Falha ao preparar Python 3.11 para o Kronos.")
        return str(self.python_root / "python.exe")

    def _prepare_source(self) -> None:
        marker = self.source_root / ".mv_commit"
        if (
            (self.source_root / "model" / "kronos.py").exists()
            and marker.exists()
            and marker.read_text(encoding="utf-8").strip() == KRONOS_SOURCE_COMMIT
        ):
            return
        zip_path = self.root / f"kronos-{KRONOS_SOURCE_COMMIT}.zip"
        if not zip_path.exists():
            self._download(KRONOS_SOURCE_URL, zip_path)
        temp_dir = self.root / "source.tmp"
        if temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        temp_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as archive:
            archive.extractall(temp_dir)
        children = [x for x in temp_dir.iterdir() if x.is_dir()]
        if len(children) != 1 or not (children[0] / "model" / "kronos.py").exists():
            raise RuntimeError("Pacote oficial do Kronos inválido.")
        if self.source_root.exists():
            shutil.rmtree(self.source_root, ignore_errors=True)
        children[0].replace(self.source_root)
        shutil.rmtree(temp_dir, ignore_errors=True)
        marker.write_text(KRONOS_SOURCE_COMMIT, encoding="utf-8")

    def install(self) -> dict[str, Any]:
        self.root.mkdir(parents=True, exist_ok=True)
        if self.status().get("ready"):
            return self.status()
        if self.install_lock.exists():
            age = time.time() - self.install_lock.stat().st_mtime
            if age < 1800:
                raise RuntimeError("Instalação do Kronos já está em andamento.")
            self.install_lock.unlink(missing_ok=True)
        self.install_lock.write_text(str(time.time()), encoding="utf-8")
        try:
            self._write_state({"ready": False, "runtime_version": RUNTIME_VERSION, "last_error": None})
            base_python = self._find_python() or self._install_python()
            if not self.venv_python.exists():
                result = self._run([base_python, "-m", "venv", str(self.venv_root)], timeout=180)
                if result.returncode != 0:
                    raise RuntimeError("Falha ao criar ambiente isolado do Kronos: " + result.stderr[-500:])
            result = self._run(
                [str(self.venv_python), "-m", "pip", "install", "--disable-pip-version-check", "--no-input", "--upgrade", "pip"],
                timeout=300,
            )
            if result.returncode != 0:
                raise RuntimeError("Falha ao atualizar pip do Kronos: " + result.stderr[-500:])
            result = self._run(
                [str(self.venv_python), "-m", "pip", "install", "--disable-pip-version-check", "--no-input", "--only-binary=:all:", *PACKAGES],
                timeout=1800,
            )
            if result.returncode != 0:
                raise RuntimeError("Falha ao instalar dependências do Kronos: " + result.stderr[-800:])
            self._prepare_source()
            self.worker_path.write_text(WORKER_SOURCE, encoding="utf-8")
            env = os.environ.copy()
            env["HF_HOME"] = str(self.cache_root)
            result = self._run(
                [str(self.venv_python), str(self.worker_path), "--self-test"],
                timeout=900,
                env=env,
            )
            if result.returncode != 0:
                raise RuntimeError("Kronos não carregou os pesos: " + (result.stderr or result.stdout)[-800:])
            state = {
                "ready": True,
                "runtime_version": RUNTIME_VERSION,
                "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "last_error": None,
                "model_id": MODEL_ID,
                "model_revision": MODEL_REVISION,
                "tokenizer_id": TOKENIZER_ID,
                "tokenizer_revision": TOKENIZER_REVISION,
                "source_commit": KRONOS_SOURCE_COMMIT,
            }
            self._write_state(state)
            return self.status()
        except Exception as exc:
            self._write_state({
                "ready": False,
                "runtime_version": RUNTIME_VERSION,
                "last_error": str(exc)[:1000],
            })
            raise
        finally:
            self.install_lock.unlink(missing_ok=True)

    async def install_async(self) -> dict[str, Any]:
        return await asyncio.to_thread(self.install)

    def predict(self, payload: dict[str, Any]) -> dict[str, Any]:
        if not self.status().get("ready"):
            raise RuntimeError("Kronos ainda não está instalado neste computador.")
        self.root.mkdir(parents=True, exist_ok=True)
        fd, temp_name = tempfile.mkstemp(prefix="mv-kronos-", suffix=".json", dir=str(self.root))
        os.close(fd)
        input_path = Path(temp_name)
        try:
            input_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            env = os.environ.copy()
            env["HF_HOME"] = str(self.cache_root)
            result = self._run(
                [str(self.venv_python), str(self.worker_path), "--input", str(input_path)],
                timeout=240,
                env=env,
            )
            lines = [line.strip() for line in result.stdout.splitlines() if line.strip().startswith("{")]
            data = json.loads(lines[-1]) if lines else {
                "ok": False,
                "error": (result.stderr or result.stdout)[-1000:],
            }
            if result.returncode != 0 or data.get("ok") is not True:
                raise RuntimeError(str(data.get("error") or "Falha na inferência Kronos."))
            return data
        finally:
            input_path.unlink(missing_ok=True)

    async def predict_async(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await asyncio.to_thread(self.predict, payload)
