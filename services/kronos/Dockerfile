FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.10.0 \
 && python -m pip install --no-cache-dir \
    numpy==2.1.3 \
    pandas==2.2.2 \
    einops==0.8.1 \
    huggingface_hub==0.33.1 \
    safetensors==0.6.2 \
    tqdm==4.67.1 \
    "fastapi[standard]" \
    httpx==0.28.1

RUN git clone https://github.com/shiyu-coder/Kronos.git /opt/kronos \
 && git -C /opt/kronos checkout 67b630e67f6a18c9e9be918d9b4337c960db1e9a

RUN python -c "from huggingface_hub import snapshot_download; snapshot_download(repo_id='NeoQuasar/Kronos-small', revision='901c26c1332695a2a8f243eb2f37243a37bea320', local_dir='/models/kronos-small'); snapshot_download(repo_id='NeoQuasar/Kronos-Tokenizer-base', revision='0e0117387f39004a9016484a186a908917e22426', local_dir='/models/kronos-tokenizer')"

WORKDIR /app
COPY server.py /app/server.py

CMD ["sh","-c","uvicorn server:app --host 0.0.0.0 --port ${PORT}"]
