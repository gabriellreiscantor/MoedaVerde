# Kronos Shadow — MoedaVerde

Integração do **Kronos-small** como quinto modelo de pesquisa, sem poder operacional.

## Contrato de segurança

- `model_key`: `kronos_small_v1`
- slot: `shadow`
- `decision_weight = 0`
- horizonte: 5 minutos
- timeframe: 1 minuto
- OHLC é suficiente; volume/amount não são inventados
- falha do Kronos não bloqueia o scanner atual
- nenhuma função deste diretório cria `mv_commands`, abre operação ou aciona o Agent
- execução automática continua restrita a DEMO e o Kronos não participa dela nesta fase

## Pinos reprodutíveis

- upstream: `shiyu-coder/Kronos@67b630e67f6a18c9e9be918d9b4337c960db1e9a`
- model: `NeoQuasar/Kronos-small@901c26c1332695a2a8f243eb2f37243a37bea320`
- tokenizer: `NeoQuasar/Kronos-Tokenizer-base@0e0117387f39004a9016484a186a908917e22426`

## Smoke test

`smoke.py` usa um fixture sanitizado de 120 candles ETH/USD de 1 minuto já coletados pelo pipeline Twelve Data do MoedaVerde. O workflow `kronos-smoke.yml` baixa os pesos públicos e exige uma previsão real de 5 candles.

O primeiro smoke real mediu cerca de 598 ms em CPU para uma trajetória de 5 candles com 120 candles de contexto e um caminho amostral. Por isso o deploy inicial foi desenhado CPU-first; três caminhos são agregados no endpoint de produção para estimar direção e dispersão.

## Produção

`modal_app.py` é o serviço serverless previsto para Modal, inicialmente com CPU para minimizar custo. Ele expõe `/health` e `/predict`. O endpoint de previsão exige `KRONOS_SHARED_SECRET`.

O navegador nunca recebe esse segredo. Ele chama `mv-kronos-shadow` no Supabase, que guarda no backend:
- `KRONOS_INFERENCE_URL`
- `KRONOS_INFERENCE_TOKEN`

A chamada do site só é habilitada quando `mv_model_registry.params.endpoint_ready === true`. Até lá, a integração fica segura e dormente, enquanto o smoke test valida o modelo.


## Deploy no Modal

O workflow manual `.github/workflows/deploy-kronos-modal.yml` publica o serviço sem armazenar segredo do Kronos no código.

Credenciais necessárias no GitHub Actions:
- `MODAL_TOKEN_ID`
- `MODAL_TOKEN_SECRET`

O endpoint `/predict` aceita apenas um JWT válido do Supabase do MoedaVerde. A Edge Function `mv-kronos-shadow` busca a URL autorizada em `mv_model_registry.params.endpoint_url`, exige `endpoint_ready=true` e só aceita host HTTPS do Modal.
