# Backtest de cópia de carteira — Pulse

Responde: **quanto eu teria ganho copiando esta carteira nos últimos 7, 15 e 30 dias, com US$ X por operação?**

Diferente do backtest de bots de Telegram, aqui ninguém compra no preço do big player:

- **Entrada com atraso real** (0, 500, 1000, 2000 ms; ~400 ms por slot): preço da curva depois do líder e de quem comprou no mesmo intervalo.
- **Nosso próprio impacto**: US$ 1.000 move o preço mais que US$ 50, e isso entra na conta.
- **Taxas do pump.fun do momento** (lidas do evento) e custo de rede estimado em cada lado.
- **Duas saídas comparadas**: regras do Pulse (stop −8%, alvo +12%, trailing 6/3, tempo 20 s, máximo 120 s, saída se o líder vende e estamos no lucro) ou espelhar a venda do líder; a venda também chega com atraso.
- **Sem preço não é ganho**: moeda que graduou durante a posição, cotada em outro token ou ativa demais para ler entra como "sem preço" ou "ignorada", nunca como vitória.

Escopo da V1: trades na curva do pump.fun cotados em SOL. Moedas já migradas para a PumpSwap ficam de fora.

## Como rodar (sem terminal)

1. Uma vez: em GitHub → Settings → Secrets and variables → Actions, criar o secret `PULSE_SOLANA_RPC_URL` com a URL RPC de um provedor (ex.: Helius). O valor nunca aparece no log nem no relatório.
2. Em Actions → **Pulse wallet backtest** → Run workflow: colar as carteiras, escolher período, valor em US$ e atrasos.
3. O resultado aparece na página da execução (resumo) e fica salvo como arquivo `pulse-wallet-backtest` (JSON completo com cada operação simulada).

Também roda localmente: `PULSE_SOLANA_RPC_URL=... node pulse/scripts/backtest-wallet.mjs --wallets <carteira> --stake-usd 50 --days 30`.

## Custo de dados

Só leitura via RPC padrão (`getSignaturesForAddress`, `getTransaction`), no máximo ~9 chamadas por segundo (o plano grátis da Helius permite 10, com 1 milhão de créditos por mês e 1 crédito por chamada). Por compra do líder: algumas páginas de assinaturas da moeda e uma leitura por trade nos ~2,5 minutos seguintes. `max_buys` (padrão 150, as mais recentes) limita o volume; moedas com mais de 3.000 transações na janela ou 600 trades nos 2,5 minutos são marcadas `MINT_TOO_ACTIVE`.

## Formato do evento

`TradeEvent` do programa `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`, decodificado das linhas `Program data:` com o layout e o discriminador do IDL oficial (`@pump-fun/pump-sdk` 4.3.1). Eventos antigos mais curtos usam 1,25% de taxa total como padrão.

O resultado entra no Ranking do app (`app/data/ranking.json`) ao fim de cada execução, se "Atualizar o ranking" estiver marcado.

Simulação sobre o passado: não é lucro realizado nem garantia de resultado futuro.
