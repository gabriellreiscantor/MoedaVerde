# Pulse — compra e venda na mesma simulação comprovadas — 2026-10-14

## Estado verificado

- Código main observado: `61f79c39058964cdbb5b5cc36d5bc9e73c6334c9` — busca compacta LAB_V4.
- Edge `pulse-independent-quote` v36 ACTIVE, `verify_jwt=true`, projeto `orobapuvftxknyxtouks`.
- Validação da publicação anterior: 116 testes locais; CI Phase 1 e SHADOW aprovados; Vercel aprovado; JS público igual ao local; 19 fontes Edge iguais ao preparado; requisição sem JWT recebeu 401.
- Nesta investigação, o usuário forneceu o resultado autenticado e foram consultados logs reais com início UTC 22:10, sem filtro incorreto de fonte. Os dois resultados abaixo vieram de `source=function_logs`, logger `PULSE_V2_ATOMIC_ROUNDTRIP`, versão `JUPITER_V2_ATOMIC_ROUNDTRIP_LAB_V4`.

## Evidência de runtime

| UTC | Cuiabá (UTC−04) | Resultado | Fee RPC da mensagem conjunta |
|---|---|---|---|
| 2026-10-14 22:18:45.518 | 18:18:45.518 | ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR | 5958 lamports |
| 2026-10-14 22:18:55.979 | 18:18:55.979 | ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR | 6021 lamports |

As duas amostras registraram a mesma estrutura quantitativa:

- Perfil ACCOUNT_BUDGET_40: BUY HTTP 400 No routes found, sem instruções verificadas.
- Perfil ACCOUNT_BUDGET_48: BUY e SELL HTTP 200, instruções verificadas, mensagem compilada. Três GETs de build no total; fallback por DEX comum não usado.
- 47 contas únicas, sendo 19 estáticas e 28 carregadas; limite 64.
- 1198 bytes de wire, 1133 bytes de mensagem; limite de wire 1232.
- 14 instruções; quatro ALTs solicitadas, quatro verificadas, quatro utilizadas.
- `message_built=true`, `compiler_status=ATOMIC_MESSAGE_COMPILED`, `failed_stage=null`, `simulation=SIMULATED_WITHOUT_RPC_ERROR`, erro RPC/instrução nulo.
- `standalone_sell_verified=false`, `costsComplete=false`, `signed=false`, `broadcast=false`.

O usuário informou saldo nativo consultado de 0.048658708 SOL e taxa conjunta da última amostra de 6021 lamports = **0.000006021 SOL**, nenhuma paga. As duas taxas são estimativas de mensagens e prioridade por amostra, não uma taxa fixa do produto.

**Limite de correlação:** logs sanitizados não incluem carteira/mint/event ID. Não inferir a identidade do token a partir de igualdade de contagens nem correlacionar retroativamente com amostras anteriores. O resultado fornecido pelo usuário e o último logger concordam nos números e status.

## O que ficou comprovado

O bloqueio de montagem foi superado neste retorno real. O fluxo de sucesso LAB_V4 exige validação de origem do BUY e registro A/B por usuário, carteira pública de laboratório salva, saldo nativo e inventário inicial zero consultados, duas rotas Metis /build verificadas, ALTs conferidas no RPC, uma mensagem v0 sem assinaturas e dentro dos limites, simulação inicial e final sem erro, taxa RPC da mensagem final e reconciliação do ComputeBudget.

A compra financia a venda **dentro da mesma execução simulada da VM**. Não houve fake de inventário inicial nem persistência de tokens na carteira. O ramo de sucesso não aceita mensagem assinada ou pagador estranho e não chama assinatura, /execute, /submit ou broadcast.

A estimativa de 6021 lamports pertence à mensagem com os dois swaps. **Não é uma taxa específica de SELL separado, duas taxas de 6021, uma taxa paga ou um resultado líquido.** Não é necessário repetir esse teste para provar novamente a mesma montagem/simulação.

## Matriz do ponto 5/5 após este avanço

| Item | Evidência atual | Situação |
|---|---|---|
| Acesso, BUY observado e quotes Jupiter V2 | Subpontos 1–4 previamente validados | Comprovados em pesquisa |
| BUY + SELL numa mensagem Metis /build | Dois logs reais sem erro; 47 contas/1198 bytes | Comprovado neste escopo de simulação |
| Fee de rede/prioridade conjunta | RPC/reconciliação por mensagem; 5958 e 6021 | Estimada, não paga |
| Rent/reservas da mensagem conjunta atual | Não avaliado pelo laboratório LAB_V4 | Pendente |
| Transfer fees Token-2022 por rota/epoch | Não avaliado para esta mensagem | Pendente |
| Custos específicos de SELL separado /order | Sem mensagem/taxa desse SELL validada | Pendente; inventário inicial positivo não demonstrado |
| Rent anterior da compra | 3002280 lamports de reserva condicional em outra amostra | Histórico, não reutilizar como custo desta mensagem |
| Slippage realizado, inclusão/MEV, fill e lucro | Sem transação própria assinada/enviada | Não observáveis como realizado neste modo |

O gate de pesquisa pode ser definido por cobertura honesta dos custos observáveis e blockers, conforme o mestre, sem exigir LIVE para provar o que não é observável em SHADOW. Porém o ledger atual ainda possui custos observáveis não avaliados. **Não fechar 5/5 apenas por sucesso nesta simulação conjunta nem mudar o significado de /build para /order.**

Fase 1 — Preço Executável continua **4/5**, com avanço concreto dentro do quinto subponto. **0/5 fases principais concluídas.** Nenhuma transação real do MoedaVerde demonstrada; `approvedForTrading=false`.

## Próximo trabalho específico

Auditar reservas, contas criadas/encerradas e eventuais transfer fees da **mensagem conjunta selecionada**, aproveitando os dados da simulação e prestate da própria tentativa. Distinguir capital exigido temporariamente, taxa irrecuperável, devolução condicional e custo embutido na quote. Reutilizar módulos ATA/rent/pagador existentes onde o contrato for compatível; não transplantar valores da compra antiga ou reexecutar o BUY antigo.

Em paralelo, o protocolo de SELL separado permanece bloqueado quando o inventário real é zero. Documentar essa limitação e a fonte de cada custo em vez de comprar tokens, pedir depósito/chaves, atribuir execução de terceiros à OKX ou chamar a simulação encadeada de SELL independente. Uma coleta futura de dados adicionais deve ter finalidade distinta de repetir a prova já obtida.
