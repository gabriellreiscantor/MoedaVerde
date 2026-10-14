# Pulse · Auditoria V2 compra simulada + venda indicativa · 2026-10-14

## Evidência anterior do usuário / servidor
- O usuário relatou no painel Jupiter V2 Metis: 8 instruções, uma assinatura exigida, uma address lookup table, mensagem de 644 bytes, `getFeeForMessage` de **6.162 lamports** e simulação RPC `SIMULATED_WITHOUT_RPC_ERROR` com **116.326 CU**.
- Uma consulta aos logs Supabase encontrou `PULSE_V2_UNSIGNED_TX_PREVIEW` em 2026-10-14T00:54:10.555Z com `fee_checked=true`, `simulated=true`, `broadcast=false`. O log, sozinho, não prova os números apresentados no browser, token específico, assinatura ou fill.
- A taxa RPC é **estimativa para a mensagem**, não tarifa efetivamente paga ou despesa final.

## Mudança técnica
- Nova função pura `v2-tx-roundtrip-audit.mjs`: conecta uma prévia autenticada `SOL→mint` montada e simulada à cotação Jupiter V2 **sem taker** de saída hipotética `mint→SOL`. Se `otherAmountThreshold` da compra for um mínimo válido e menor que o esperado, consulta também uma saída nesse mínimo.
- Usa a taxa observada por `getFeeForMessage` apenas no lado **compra**, sem deduzir duas vezes taxas já embutidas no `outAmount`.
- Deixa a **taxa-base de 5000 lamports da venda** apenas como hipótese ilustrativa, explicitamente não medida, e discrimina prioridades, tips, ATA/rent, Token-2022, falhas, slippage realizado, inclusão e MEV como desconhecidos.
- Exige cotação de venda coerente, fresca e proveniente do próprio `quote_out_raw` da transação de compra montada.
- Um único botão **SIMULAR TAXAS SEM OPERAR** passa a mostrar a auditoria adicional em Resultados → Ponto 5/5.

## Estado / limitações
- 4/5 da Fase 1; **5/5 permanece aberto**, nenhuma das 5 fases gerais fechada.
- Venda sem token mantido em carteira é **só cotação**, sem transação de saída montada/simulada. Um preço mínimo cotado não é garantia de venda futura.
- SHADOW ONLY; nenhuma assinatura, ordem real, controle da OKX Wallet, transação ou alteração de design.

## Validação manual da v21 em 2026-10-14 (usuário autenticado)

### Evidência visual / texto informado pelo usuário
- Meta-aggregator V2 via **Metis**, compra `0.010000000 SOL`.
- Prévia de transação sem assinatura: **8 instruções**, **1 assinatura exigida**, **1 tabela de endereços**, **mensagem com 644 bytes**.
- `getFeeForMessage` apresentou **5182 lamports** (0.000005182 SOL), não comprovados como taxa efetivamente paga.
- `simulateTransaction` apresentou **`SIMULATED_WITHOUT_RPC_ERROR`**, com **116326 compute units**.
- Venda **somente cotada**, assumindo tokens hipoteticamente recebidos: **0.009727198 SOL**, com `otherAmountThreshold=0.009727198 SOL` mostrado no painel; não significa saída garantida.
- Diferença bruta da cotação: **-0.000272802 SOL**, ou **-2.72802%** do stake.
- Após subtrair apenas a taxa da mensagem de COMPRA estimada por RPC: **-0.000277984 SOL** (**-2.77984%**).
- Após subtrair adicionalmente **5000 lamports de taxa-base fictícia de VENDA**: **-0.000282984 SOL** (**-2.82984%**). Este segundo custo **NÃO** foi medido na venda e não pode ser considerado P/L líquido.
- Venda indicativa no volume equivalente ao **mínimo de compra**: **0.009629957 SOL**, antes de quaisquer custos externos; este é um segundo cenário hipotético, não piso executável.
- Diferença desse segundo cenário vs. o stake: **-0.000370043 SOL** (**-3.70043%**) antes de custos externos.

### Evidência independente do servidor
- Consulta ao Supabase `function_logs`, em `2026-10-14T01:01:42.878Z`, confirmou:
  `PULSE_V2_UNSIGNED_TX_PREVIEW` com `status=UNSIGNED_TRANSACTION_RESEARCH_ONLY`, `fee_checked=true`, `simulated=true`, `exit_audit_status=PARTIAL_BUY_SIMULATED_SELL_INDICATIVE`, `broadcast=false`.
- O log comprova as classes de execução da função; **os números exatos da taxa e da cotação vieram do texto exibido ao usuário**, não do log servidor.
- `getFeeForMessage` para a mensagem pode refletir componentes de prioridade; não deduzir um valor de prioridade separado sem inspecionar as instruções Compute Budget e a tarifa efetiva.
- A diferença entre o teste anterior do usuário (6162 lamports) e o atual (5182 lamports) **não prova** a causa da variação sem análise da mensagem, bloco e instruções; ambos são estimativas por consulta RPC.

### Estado
- Evidência SHADOW significativa de **prévia de compra montada e simulada + venda indicativa**.
- **Fase 1 permanece 4/5**. Não há saída assinada/simulada contra saldo real de token, tarifa efetivamente paga, garantia de inclusão/fill, slippage realizado ou custos integrais.
- Não converter resultados indicativos em alegação de rentabilidade. Não solicitar nova compra apenas para qualificar o projeto. Nenhuma alteração de design.
