# Pulse · evidência independente de vendas históricas · 2026-10-14

## Ponto de partida conferido diretamente no Supabase
- 2.422 eventos `SELL` com `provider=pumpdev`, 270 mints e 2.422 assinaturas distintas entre 09/10 e 14/10 (consulta agregada no banco, não atestado de fills);
- 2.305 eventos `BUY`, 271 mints;
- 571 pares wallet/mint vistos; 296 pares com pelo menos um BUY e um SELL registrados;
- Evidência do `Ponto 5/5` v28 de compra já auditada: 2 ATAs ausentes, legacy rent 1.488.440 lamports, Token-2022 170 bytes/1.513.840 lamports, soma 3.002.280 lamports, duas instruções com pagador igual à carteira pública de pesquisa. Nenhum débito/assinatura demonstrado.

## Implementação: histórico SELL sem repetir compra
- Novo endpoint autenticado `action=audit_historical_sells`, `research_only=true`, dentro de `pulse-independent-quote`. Usa apenas PostgREST com o JWT do usuário, `user_id` e RLS, eventos `provider=pumpdev`, `side=SELL`.
- Seleciona até quatro eventos distintos wallet+mint dentre os 20 mais recentes autorizados; sem nomes públicos expostos nem amostras falsas.
- Para cada assinatura invoca **somente** Solana JSON-RPC `getTransaction` com `encoding=jsonParsed`, `commitment=confirmed` e `maxSupportedTransactionVersion=0`.
- Em função pura `v2-historical-sell-evidence.mjs`, verifica correspondência da assinatura, sucesso `meta.err=null`, a carteira como signatária e taxa efetivamente registrada `meta.fee`. Só marca token vendido observacionalmente quando os saldos pré/pós do **mesmo índice da conta e owner+mint verificados** indicam redução; conta encerrada ou dado ausente permanece inconclusivo.
- Retorna agregados mínimos de taxas históricas, número de candidatos e de reduções observadas, sem revelar signature, wallet, mint, logs RPC, tx bytes, private key, ou outro dado de usuário.
- A tela `Resultados` consulta uma única vez por sessão ao abrir (não reexecuta o teste Jupiter BUY); existe botão opcional para reconsultar quando o usuário desejar.
- Sem assinatura, sem swap, sem transmissão, sem carteiras externas assinadoras.

## Não inferir
- **Vendas históricas pumpdev** ≠ **venda Jupiter V2 assinável da carteira OKX de pesquisa**. O instrumento testa proveniência e faixas reais de taxas de rede; não prova taxa de prioridade futura, capital/tokens disponíveis, slippage, roteamento Jupiter V2 ou fill próprio.
- O caminho atual para `5/5` ainda exige auditoria de SELL específico ou declaração explícita de escopo limitado SHADOW. **Fase 1 continua 4/5**; 0/5 fases gerais concluídas. Nenhum lucro realizado pelo MoedaVerde.
