# Pulse — caixa na VM, custos internos e reservas da venda isolada — 2026-10-15

## Estado e objetivo

Continuação autorizada pelo usuário para resolver as três verificações do quinto ponto: movimentos internos, custo específico da venda isolada e conciliação. **Preço Executável 4/5**. A reserva da coleta LAB_V7 das 00:07 já foi comprovada: 4/4 ATAs, 6050280 lamports, taxa conjunta 5550; não repetir o teste antigo de BUY nem voltar ao diagnóstico de dimensão desconhecida.

Base viva reverificada: main `5ff93e422513d32d4cb66c72837660d0a528c7a7`, Edge v39 ACTIVE, JWT=true, 20 fontes. Os dados reais anteriores permanecem registrados no checkpoint de reservas. Não reutilizar os valores daquela rota como se fossem o custo de uma nova mensagem.

## Implementar — LAB_V8

### Caixa da mesma execução

Novo `v2-simulation-cash-audit.mjs`. O SDK fornece internamente a ordem real de todas as contas da mensagem v0, incluindo ALTs previamente validados, flags writable, instruções decodificadas e derivador de ATA. Nenhuma chave ou mensagem é retornada/logada pelo novo relatório.

A auditoria exige simulação sem erro, preBalances/postBalances completos da **mesma resposta VM**, números exatos e seguros, fee da VM igual ao getFeeForMessage já reconciliado e conservação de lamports: soma dos saldos iniciais menos soma dos finais igual à taxa. Confere ordem de loadedAddresses, contas únicas e ausência de alteração de saldo de contas readonly. Dados ausentes ou contraditórios não viram zero. Falha opcional da auditoria não apaga a simulação original comprovada.

Reconstrói movimentos conhecidos por System transfer/create, transferências WSOL do SPL Token e CloseAccount, top-level e CPI. Suporta instruções internas parsed, parcialmente decodificadas com endereços e compiled com índices/base58. Pilha/índices/grupos/limites são conferidos; até 512 instruções internas. Descobre ATAs em CPI com PDA/token program/holder/mint verificados. Registros de tokens contraditórios, decimais nativos incorretos, instruções financeiras desconhecidas, ordens inválidas ou movimentos que não conciliam mantêm o trace parcial.

Separa financiamento de ATA, retorno desse financiamento ao fechar a conta e restante do saldo devolvido. **Fechar WSOL pode devolver reserva e valor da operação juntos**: não tratar todo o crédito como refund de rent. O trace é comparado a todos os saldos finais; se não fechar, valores inferidos de devolução, fluxo bruto e pico não recebem comprovação.

O débito de caixa do owner, a variação de lamports nos endereços de ATAs verificadas e o restante após taxa/variação de ATAs ficam separados. Identidade das ATAs retidas depende dos postTokenBalances da própria VM. O restante não é chamado de taxa nem P&L: tokens residuais não foram avaliados. O pico reconstruído cobre **somente movimentos conhecidos**; escritas diretas intermediárias de programas, que se anulem antes do saldo final, não são observadas passo a passo. Nunca declarar pico integral a partir desse trace.

### Venda isolada

A mesma mensagem Metis SELL unsigned, já compilada, agora recebe a própria auditoria condicional de ATAs/mints/época/rent. Não copiar a reserva conjunta. Mesmo com a simulação bloqueada por inventário, a exigência condicional de contas pode ser calculada pelo chain snapshot, com fonte/escopo explícitos.

Uma simulação SELL com erro não fornece ledger de execução: saldos de rollback, parcial ou fee-only não viram venda concluída. `standalone_sell_verified=false`, inventário persistido=false e todas as flags de negociação continuam false. A guarda de inventário do caminho /order não é alterada. Não comprar tokens, usar override de saldo ou simular outra carteira como se fosse a própria.

Cache de custo **por requisição**, com Promises para leituras idênticas entre as duas mensagens; até 32 chamadas distintas de pesquisa de componentes, sem retry. Getters Token-2022 continuam readonly. As duas simulações originais da mensagem conjunta e a simulação própria da venda não são eliminadas pelo cache. Frescor da quote SELL é novamente avaliado ao terminar a auditoria adicional.

### Quadro de conciliação

`cost_summary` separa taxa de rede total (prioridade já incluída), reserva única de ATAs, pico condicional só de rent, soma conservadora entrada + taxa + pico e os resultados do caixa da VM. Essa soma cobre componentes conhecidos; não é garantia de capital integral. Não subtrair novamente taxas de DEX embutidas nos outAmounts nem somar a taxa SELL isolada à taxa conjunta como se ambas fossem pagas no mesmo teste.

Para a mensagem SELL, a entrada nativa é zero e o orçamento conhecido é rede + pico condicional de contas. O token de entrada exigido fica explicitamente fora desse orçamento de SOL; saldo de SOL suficiente não supera inventário zero.

UI e logger mostram status, quantias, contagens e escopos agregados. Nada de endereços, assinaturas, payloads privados ou exceções. Sem alterações de schema, RLS, auth ou dependência de runtime.

## Testar

**168 testes Jupiter V2 aprovados**, nos 15 arquivos da suíte, com resumo TAP completo de cada arquivo, zero falhas/cancelamentos; `node --check pulse/dashboard.js` aprovado. Novos casos incluem caixa/fee/capital, WSOL e refunds, ALTs, base58/índices, CPI-only ATA, conta prefundada, trace ausente, débito direto não modelado, SELL falho, dados/fee/slots inválidos, identidade conflitante, limites e ausência de chaves nos relatórios. Integração confere reservas próprias do SELL e cache sem apagar a prova original. SDK real fixado 1.98.4; fixtures do provider não são prova de Jupiter em produção.

### Teste RPC real de financiamento e devolução

Executado apenas na VM do mainnet público: criar idempotentemente e fechar uma ATA Token-2022 do owner público de pesquisa, sobre mint de referência, com assinaturas zero. Ausência inicial consultada e pré/pós-saldo da ATA verificados. Nenhuma assinatura/envio/transação persistida ou operação de compra/venda.

Resultado admitido: **simulação e getFeeForMessage no mesmo slot 457105046**. Caixa e trace conciliados; quatro instruções internas, dois movimentos de lamports e um fechamento:

| Componente | Lamports |
|---|---:|
| Financiamento da ATA | 1513840 |
| Devolução desse financiamento ao owner na VM | 1513840 |
| Variação final de capital no endereço ATA | 0 |
| Taxa VM e RPC | 5000 |
| Débito nativo final do owner na VM | 5000 |
| Restante após taxa e variação da ATA | 0 |
| Pico reconstruído dos movimentos conhecidos, com taxa | 1518840 |

Uma consulta anterior retornou fee nula por blockhash expirado; outra teve 22 slots de diferença e foi rejeitada pelo critério de comparação. A amostra admitida usou o mesmo blockhash e leituras paralelas, sem relaxar o limite. O exemplo acima comprova o parser e a conciliação de funding/refund; **não é a rota Jupiter das 00:07 nem uma nova execução SELL do usuário**.

Fontes primárias: documentação oficial Solana `simulateTransaction` (incluindo fee, pre/postBalances, loadedAddresses e innerInstructions), layouts oficiais do SDK System Program e fonte Token-2022/ATA já conferida. Snapshot de chain de outro momento nunca é usado como prestate da conciliação VM.

## Publicação e limite atual

Publicado no commit de código **`5588516d8a1df6fe97c816e1d8212b1e58809310`**. Edge **v40 ACTIVE**, publicada em **2026-10-15 04:36:28.833 UTC / 00:36:28 de Cuiabá**, JWT=true, **21 fontes integralmente iguais** ao payload conferido. GitHub Actions `Pulse Phase 1` e `Pulse SHADOW tests` concluídos com sucesso nesse SHA; Vercel success. JavaScript público HTTP 200, **176389 bytes**, idêntico ao arquivo validado, SHA-256 `e7c0a90cb59edae4bfe18f275000ed3e6581978a1757dc5d0babcf2f5e467710`. Chamada anônima HTTP 401.

Consulta pontual de logs entre a publicação e **04:37:49 UTC** não retornou nova coleta do laboratório. Isso não prova ausência de interação do usuário. A coleta protegida usa a sessão do painel ao atualizar Resultados e executa os novos campos automaticamente.

As três verificações estão implementadas e o mecanismo de caixa tem prova RPC real independente. **A primeira coleta autenticada LAB_V8 sobre uma rota Jupiter selecionada ainda precisa ser conferida**; não atribuir números fictícios ao novo quadro. O quinto ponto não é encerrado por código/testes/deploy. O escopo de custos pesquisados e os limites da venda bloqueada continuam explícitos; `costsComplete=false`, `approvedForTrading=false`, `signed=false`, `broadcast=false`, sem fill ou lucro.

## Coleta LAB_V8 recebida após a atualização do usuário

Log autenticado `PULSE_V2_ATOMIC_ROUNDTRIP` de **2026-10-15 04:42:43.906 UTC / 00:42:43.906 de Cuiabá**, Edge v40. BUY e SELL Metis HTTP 200, perfil ACCOUNT_BUDGET_48, 38 contas, 1083 bytes, simulação conjunta sem erro. A primeira tentativa de BUY com orçamento 40 recebeu HTTP 400, motivo exato NO_ROUTE_FOR_REQUEST; o perfil seguinte foi validado normalmente.

| Evidência da mensagem desta coleta | Resultado |
|---|---:|
| Taxa conjunta VM/RPC, estimada e não paga | 8211 lamports |
| Reserva condicional de quatro ATAs, 4/4 dimensões verificadas | 6050280 lamports |
| Rent condicional não devolvido na mensagem | 4561840 lamports |
| Débito nativo final do owner na mesma VM | 6244765 lamports |
| Variação de lamports nas ATAs verificadas da mesma VM | 4561840 lamports |
| Restante após taxa e variação de ATAs, sem avaliação de tokens residuais | 1674714 lamports |
| Financiamento de ATAs identificado nas instruções, incluindo repetições | 7538720 lamports |
| Criação de outras contas financiada pelo owner | 1346200 lamports |
| Taxa própria estimada do SELL isolado | 8211 lamports |
| Reserva condicional própria do SELL isolado | 4536440 lamports |

**Caixa final conciliado:** 6244765 = 8211 + 4561840 + 1674714. Conservação de lamports de todas as contas confirmada pela mesma resposta VM. Esse restante não é taxa nem lucro. Não inferir dele um refund, seu destino ou o custo líquido de uma futura venda.

**Trace ainda parcial em LAB_V8:** 45 instruções internas, 11 movimentos identificados, dois CloseAccount e nenhum movimento classificado como inválido pela função de movimentos. Devoluções brutas e pico reconstruído continuam nulos. O logger V8 não expunha o contador de saldos divergentes nem as rejeições anteriores à função de movimentos; por isso esse log **não permite determinar** se houve movimento direto não modelado, instrução fora do limite de leitura ou outra divergência. Não inventar essa causa.

SELL isolado: mensagem própria com fee e reserva estimadas, execução bloqueada por inventário inicial zero; simulação com InstructionError(5, Custom6025). Não usar o saldo pós-falha como prova de venda concluída. Transfer fee dos quatro mints de rota verificada sem configuração de taxa. Onze consultas distintas no cache de pesquisa de custos, sem novos limites relaxados.

Resultado do ciclo: reserva e quadro de caixa final comprovados no runtime; **atribuição dos movimentos internos ainda é a pendência do quinto ponto. Preço Executável permanece 4/5.**

## Correção e diagnóstico LAB_V9

Encontradas duas limitações reproduzidas por testes: (1) o identificador de WSOL usava apenas pre/postTokenBalances e perdia contas temporárias criadas e fechadas dentro da VM; (2) payloads opacos de eventos CPI podiam ultrapassar o limite pequeno das instruções financeiras e invalidar o trace antes da contagem de movimentos desconhecidos. Não atribuir a elas a causa exata da coleta acima sem o novo runtime.

O auditor V2 aceita proveniência de WSOL por criação de ATA bem-sucedida com PDA/mint/token program verificados, inclusive sem linha de token inicial/final. Identidades contraditórias continuam bloqueadas. Payloads de programas externos são mantidos opacos, com limite de 8192 bytes ou 11200 caracteres base58, sem interpretá-los como transferências; layouts System/Token/ATA continuam com limite de 256 bytes. Uma alteração de saldo não explicada continua deixando o trace parcial mesmo com eventos opacos válidos. Isso não prova ausência de escritas diretas intermediárias que se anulem.

Novo diagnóstico agregado distingue instruções sem leitura, grupos/pilhas inválidos, conflitos de identidade e saldos sem atribuição. Lista somente índices anônimos da mensagem, papel e deltas; não endereços, assinatura, payload nem saldo absoluto. Há no máximo 64 linhas. Contas que o owner financiou fora de ATA têm a variação final de lamports separada, sem afirmar que esse capital é recuperável. A nova subtração contábil é apenas um restante de caixa, não P&L.

**172 testes Jupiter V2 aprovados em 15 arquivos**, TAP integral, zero falhas/cancelamentos; sintaxe do dashboard aprovada. Novos casos: WSOL temporário sem token snapshots, transferências sem identidade continuam bloqueadas, evento CPI grande sem movimento não cria falso erro, evento opaco com débito não explicado continua parcial, limites e dados inválidos, diagnóstico sem chaves e criação não-ATA separada. Sem nova dependência, alteração de auth/RLS, assinatura, envio ou compra de inventário.

Publicado no commit de código **`357b3aaaef1b60414d5e4adf7fa682d8f49a6bfe`**. Edge **v41 ACTIVE**, publicada em **2026-10-15 04:51:09.454 UTC / 00:51:09.454 de Cuiabá**, JWT=true, **21 fontes integralmente iguais** ao payload. GitHub Actions `Pulse Phase 1` e `Pulse SHADOW tests` success nesse SHA; Vercel success. JavaScript público HTTP 200, **177388 bytes**, SHA-256 `366d945d76c866eceec56c2a438bad5d92e889200fb4c9b29f2eb824b5f96ac7`, idêntico ao arquivo testado. POST anônimo continua HTTP 401.

A resposta RPC real de ATA create/close do slot 457105046, já coletada no ciclo anterior, também foi reprocessada pelo novo auditor: caixa e trace conciliados, débito 5000 e todos os diagnósticos inválidos/divergentes zero. **Reprocessamento da mesma amostra, não nova simulação, nova rota Jupiter nem nova coleta do usuário.**

A coleta autenticada **LAB_V9 sobre a rota Jupiter ainda não está verificada** neste checkpoint. A sessão protegida do usuário em Resultados executa a coleta ao atualizar; não acessar JWT, reduzir auth, comprar inventário ou repetir o BUY antigo para contornar isso. Não anunciar 5/5 por correção, teste ou deploy. Próxima análise: comparar `vm_trace_diagnostics` e `vm_native_movements`, distinguir falha de leitura de alteração de saldo realmente não modelada, e manter o quinto ponto aberto enquanto houver atribuição pendente.

## LAB_V9 confirmado — conciliação interna concluída

Usuário informou nova atualização. Coleta autenticada `PULSE_V2_ATOMIC_ROUNDTRIP` em **2026-10-15 04:57:10.901 UTC / 00:57:10.901 de Cuiabá**, LAB_V9. Edge viva reverificada: **v41 ACTIVE, JWT=true, 21 fontes**. Nenhum novo deploy, teste manual de BUY, assinatura ou envio foi necessário para esta confirmação.

**Resultado:** mensagem conjunta Metis BUY→SELL compilada, 38 contas e 1083 bytes; dois builds HTTP 200, simulação sem erro. `VM_NATIVE_BALANCES_RECONCILED` e **`KNOWN_NATIVE_MOVEMENTS_RECONCILE_TO_VM`**. Quarenta e seis instruções internas, onze movimentos conhecidos e dois CloseAccount. Todas as contagens inválidas e todos os saldos divergentes são **zero**; catorze instruções opacas preservadas sem interpretar seus eventos como transferências. A nova coleta comprova que o trace passou; não isola qual limitação causou a coleta V8 anterior, pois mensagens/tempo/estado podem variar.

| Evidência desta coleta | Lamports |
|---|---:|
| Taxa conjunta VM/RPC, estimada e não paga | 8136 |
| Reserva condicional de ATAs únicas, quatro dimensões verificadas | 6050280 |
| Financiamento de ATAs identificado nas instruções, incluindo recriações | 7538720 |
| Devolução ao owner do financiamento dessas ATAs | 2976880 |
| Lamports retidos nos endereços de ATAs verificados | 4561840 |
| Criação de outros endereços financiada pelo owner | 1346200 |
| Variação final nesses outros endereços financiados | 1346200 |
| Saídas brutas conhecidas do owner | 18884920 |
| Entradas brutas conhecidas no owner, por CloseAccount | 12649781 |
| Parte do CloseAccount além do financiamento de ATA desta mensagem | 9672901 |
| Débito nativo final do owner na mesma VM | 6243275 |
| Restante de caixa após rede e deltas dos endereços financiados | 327099 |
| Pico reconstruído dos movimentos conhecidos, com taxa | 17404616 |
| Taxa própria estimada da mensagem SELL isolada | 8136 |
| Reserva condicional própria do SELL isolado | 4536440 |

Quatro identidades verificadas por aritmética BigInt sobre os valores do log:

- Caixa: 18884920 − 12649781 + 8136 = **6243275**.
- ATAs: 7538720 − 2976880 = **4561840**.
- Decomposição nativa: 8136 + 4561840 + 1346200 + 327099 = **6243275**.
- Pico conhecido desta amostra: entrada 10000000 + taxa 8136 + rent 6050280 + criação não-ATA 1346200 = **17404616**.

O quadro conservador anterior de entrada+rede+rent, **16058416**, exclui explicitamente a criação não-ATA; não o chamar de capital integral. O pico acima cobre somente movimentos conhecidos e não prova ausência de escritas diretas intermediárias que se anulem. O financiamento não-ATA não é chamado de taxa nem de capital recuperável; o restante 327099 não é lucro, pois tokens residuais não foram avaliados. Não contar de novo prioridade, taxas já incluídas nas quotes ou a taxa de uma mensagem SELL separada.

As três verificações técnicas desta rodada estão confirmadas no escopo observado: **(1)** movimentos internos conhecidos conciliados, **(2)** fee e reserva condicionais próprias da venda isolada, **(3)** quadro final de caixa reconciliado. Essa conclusão **não** significa custos integrais ou execução comprovada.

**Bloqueio remanescente do Preço Executável:** venda independente da carteira de laboratório sem inventário inicial positivo do token. O SELL isolado permanece `ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED`, com `BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY`; simulação própria InstructionError(5, Custom6025), sem ledger de execução admitido. Não interpretar o código Custom como motivo comprovado além do diagnóstico explícito de inventário. A ausência de token é distinta do saldo nativo de SOL. Metis /build não passa a ser /order, venda isolada concluída ou fill.

**Preço Executável permanece 4/5 no critério estrito atual; a auditoria desta simulação terminou.** Não reabrir a pendência do parser sem nova evidência nem pedir que o usuário repita o BUY antigo. Não renomear silenciosamente o objetivo para afirmar 5/5 de execução. O possível fechamento de 5/5 exclusivamente como pesquisa/readiness exige escopo explícito; não equivale à comprovação de uma venda independente. Todos os indicadores de custos integrais, fill, aprovação para negociação, assinatura e broadcast permanecem false. A etapa operacional depende de inventário real autorizado; não criar esse inventário, comprar tokens ou recuperar credenciais por conta própria.

### Atualização posterior — critério de pesquisa explicitado e validado

Na continuação autorizada seguinte, o critério do BLOCO C do superprompt v29 foi aplicado explicitamente: **5/5 PESQUISA DE CUSTO/READINESS**, em Metis /build, no instante da amostra, com condições de execução bloqueada documentadas. A coleta real LAB_V9 acima passou no novo validador automático; não foi necessário comprar tokens nem repetir a simulação. O fechamento se refere à pesquisa e não altera o 4/5 do critério estrito de execução mencionado no registro histórico acima. As flags de custos integrais/execução continuam false. Estado atual e matriz de provas: [SHADOW_GATE_VALIDATED](MOEDAVERDE_PULSE_2026-10-15_SHADOW_GATE_VALIDATED.md). Não voltar a exigir um fill real para concluir essa pesquisa nem chamar esse fechamento de execução real comprovada.
