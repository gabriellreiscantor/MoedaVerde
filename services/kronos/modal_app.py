import os
import sys
import time

import modal

APP_NAME = "moedaverde-kronos-shadow"
SOURCE_COMMIT = "67b630e67f6a18c9e9be918d9b4337c960db1e9a"
MODEL_ID = "NeoQuasar/Kronos-small"
MODEL_REVISION = "901c26c1332695a2a8f243eb2f37243a37bea320"
TOKENIZER_ID = "NeoQuasar/Kronos-Tokenizer-base"
TOKENIZER_REVISION = "0e0117387f39004a9016484a186a908917e22426"
SUPABASE_URL = "https://orobapuvftxknyxtouks.supabase.co"
SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Z6czo8zBCg5-Dw0lvD1Uvg_UHw5AM0r"

app = modal.App(APP_NAME)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git")
    .pip_install(
        "torch==2.10.0",
        index_url="https://download.pytorch.org/whl/cpu",
    )
    .pip_install(
        "numpy==2.1.3",
        "pandas==2.2.2",
        "einops==0.8.1",
        "huggingface_hub==0.33.1",
        "safetensors==0.6.2",
        "tqdm==4.67.1",
        "fastapi[standard]",
        "httpx==0.28.1",
    )
    .run_commands(
        "git clone https://github.com/shiyu-coder/Kronos.git /opt/kronos",
        "git -C /opt/kronos checkout " + SOURCE_COMMIT,
        "python -c \"from huggingface_hub import snapshot_download; "
        "snapshot_download(repo_id='NeoQuasar/Kronos-small', revision='901c26c1332695a2a8f243eb2f37243a37bea320', local_dir='/models/kronos-small'); "
        "snapshot_download(repo_id='NeoQuasar/Kronos-Tokenizer-base', revision='0e0117387f39004a9016484a186a908917e22426', local_dir='/models/kronos-tokenizer')\"",
    )
)

_predictor = None

def load_predictor():
    global _predictor
    if _predictor is not None:
        return _predictor
    sys.path.insert(0, "/opt/kronos")
    from model import Kronos, KronosPredictor, KronosTokenizer
    tokenizer = KronosTokenizer.from_pretrained("/models/kronos-tokenizer")
    model = Kronos.from_pretrained("/models/kronos-small")
    model.eval()
    _predictor = KronosPredictor(model, tokenizer, device="cpu", max_context=512)
    return _predictor

def infer(payload):
    import numpy as np
    import pandas as pd
    import torch

    candles = payload["candles"]
    if len(candles) < 40 or len(candles) > 512:
        raise ValueError("invalid context")
    df = pd.DataFrame(candles)
    x_ts = pd.to_datetime(df["ts"], unit="ms", utc=True)
    y_ts = pd.date_range(start=x_ts.iloc[-1] + pd.Timedelta(minutes=1), periods=5, freq="min")
    predictor = load_predictor()

    paths = []
    started = time.perf_counter()
    for i in range(3):
        torch.manual_seed(20261006 + i)
        out = predictor.predict(
            df=df[["open","high","low","close"]],
            x_timestamp=x_ts,
            y_timestamp=pd.Series(y_ts),
            pred_len=5,
            T=1.0,
            top_p=0.9,
            sample_count=1,
            verbose=False,
        )
        paths.append([float(v) for v in out["close"].tolist()])

    arr = np.asarray(paths, dtype=float)
    entry = float(df["close"].iloc[-1])
    final = arr[:, -1]
    buy_probability = float(np.mean(final > entry))
    expected_price = float(np.mean(final))
    trajectory = [float(v) for v in np.mean(arr, axis=0)]
    uncertainty = float(np.std(final) / max(abs(entry), 1e-12))
    return {
        "model_key": "kronos_small_v1",
        "model_id": MODEL_ID,
        "model_revision": MODEL_REVISION,
        "tokenizer_id": TOKENIZER_ID,
        "tokenizer_revision": TOKENIZER_REVISION,
        "source_commit": SOURCE_COMMIT,
        "shadow_only": True,
        "decision_weight": 0,
        "symbol": str(payload["symbol"]).upper(),
        "horizon_minutes": 5,
        "sample_paths": 3,
        "entry_price": entry,
        "expected_price": expected_price,
        "direction": "BUY" if expected_price > entry else "SELL",
        "buy_probability": buy_probability,
        "uncertainty": uncertainty,
        "trajectory": trajectory,
        "path_final_prices": [float(v) for v in final.tolist()],
        "latency_ms": round((time.perf_counter() - started) * 1000),
    }

async def verify_supabase_user(auth_header: str) -> bool:
    if not auth_header.startswith("Bearer "):
        return False
    import httpx
    async with httpx.AsyncClient(timeout=8.0) as client:
        response = await client.get(
            SUPABASE_URL + "/auth/v1/user",
            headers={
                "Authorization": auth_header,
                "apikey": SUPABASE_PUBLISHABLE_KEY,
            },
        )
    return response.status_code == 200

@app.function(
    image=image,
    cpu=2.0,
    memory=4096,
    timeout=90,
    scaledown_window=300,
    max_containers=4,
)
@modal.asgi_app()
def web():
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse

    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @api.get("/health")
    async def health():
        return {
            "ok": True,
            "model_key": "kronos_small_v1",
            "shadow_only": True,
            "decision_weight": 0,
            "device": "cpu",
        }

    @api.post("/predict")
    async def predict(request: Request):
        auth = request.headers.get("authorization", "")
        if not await verify_supabase_user(auth):
            return JSONResponse({"error":"UNAUTHORIZED"}, status_code=401)
        try:
            payload = await request.json()
            if payload.get("model_key") != "kronos_small_v1":
                raise ValueError("invalid model")
            if int(payload.get("timeframe_seconds", 0)) != 60 or int(payload.get("horizon_minutes", 0)) != 5:
                raise ValueError("invalid horizon")
            return infer(payload)
        except Exception as exc:
            return JSONResponse({"error":"INVALID_INPUT","detail":str(exc)[:200]}, status_code=400)

    return api
