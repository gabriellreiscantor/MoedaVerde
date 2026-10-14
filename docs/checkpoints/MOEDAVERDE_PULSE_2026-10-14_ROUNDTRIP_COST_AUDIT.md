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
