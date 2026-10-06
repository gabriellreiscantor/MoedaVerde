import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from huggingface_hub import snapshot_download

SOURCE_COMMIT = "67b630e67f6a18c9e9be918d9b4337c960db1e9a"
MODEL_ID = "NeoQuasar/Kronos-small"
MODEL_REVISION = "901c26c1332695a2a8f243eb2f37243a37bea320"
TOKENIZER_ID = "NeoQuasar/Kronos-Tokenizer-base"
TOKENIZER_REVISION = "0e0117387f39004a9016484a186a908917e22426"

upstream = os.environ.get("KRONOS_UPSTREAM_PATH", "/tmp/Kronos")
sys.path.insert(0, upstream)
from model import Kronos, KronosPredictor, KronosTokenizer  # noqa: E402

fixture_path = Path(__file__).with_name("fixtures") / "eth_usd_1m_real_20261006.json"
fixture = json.loads(fixture_path.read_text())
candles = fixture["candles"]
assert len(candles) >= 40

df = pd.DataFrame(candles).rename(columns={"open":"open","high":"high","low":"low","close":"close"})
x_ts = pd.to_datetime([x["ts"] for x in candles], unit="ms", utc=True)
y_ts = pd.date_range(start=x_ts[-1] + pd.Timedelta(minutes=1), periods=5, freq="min")

tokenizer_path = snapshot_download(repo_id=TOKENIZER_ID, revision=TOKENIZER_REVISION)
model_path = snapshot_download(repo_id=MODEL_ID, revision=MODEL_REVISION)

started = time.perf_counter()
tokenizer = KronosTokenizer.from_pretrained(tokenizer_path)
model = Kronos.from_pretrained(model_path)
model.eval()
predictor = KronosPredictor(model, tokenizer, device="cpu", max_context=512)

torch.manual_seed(20261006)
pred = predictor.predict(
    df=df[["open","high","low","close"]],
    x_timestamp=pd.Series(x_ts),
    y_timestamp=pd.Series(y_ts),
    pred_len=5,
    T=1.0,
    top_p=0.9,
    sample_count=1,
    verbose=False,
)
latency_ms = round((time.perf_counter() - started) * 1000)
values = [float(x) for x in pred["close"].tolist()]
if len(values) != 5 or not all(math.isfinite(x) and x > 0 for x in values):
    raise SystemExit("invalid Kronos forecast")

entry = float(candles[-1]["close"])
expected = float(values[-1])
result = {
    "ok": True,
    "fixture_source": fixture["source"],
    "symbol": fixture["symbol"],
    "context_candles": len(candles),
    "horizon_minutes": 5,
    "entry_price": entry,
    "expected_price": expected,
    "direction": "BUY" if expected > entry else "SELL",
    "trajectory": values,
    "latency_ms_cpu_including_model_load": latency_ms,
    "source_commit": SOURCE_COMMIT,
    "model_id": MODEL_ID,
    "model_revision": MODEL_REVISION,
    "tokenizer_id": TOKENIZER_ID,
    "tokenizer_revision": TOKENIZER_REVISION,
}
Path("kronos-smoke-result.json").write_text(json.dumps(result, indent=2) + "\n")
print(json.dumps(result, indent=2))
