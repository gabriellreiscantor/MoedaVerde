# Pulse — 5/5 da pesquisa de custos e condições da venda

## Resultado e critério

Na continuação autorizada de 15/10, após o usuário pedir a validação correta de 5/5, foi revisto o critério usado nas respostas anteriores. O item em desenvolvimento é **pesquisa SHADOW de custos/readiness**. A falta de inventário precisa produzir uma condição de venda bloqueada com custos condicionais conhecidos; ela não obriga comprar tokens nem obter fill real para concluir a pesquisa desse escopo. A resposta anterior misturava esse marco com comprovação de execução independente.

O próprio superprompt v29, seção BLOCO C, prevê `5/5 PESQUISA DE CUSTO/READINESS` quando o escopo observado estiver coberto e os limites explícitos. Esse é o critério aplicado agora. **Não há fechamento de 5/5 de execução real ou de custos futuros integrais.** O escopo aceito é a rota observada **Jupiter V2 Metis /build, no instante da simulação**, com inventário inicial zero, mensagem conjunta simulada e custo/condição próprios da venda isolada. Não estender o resultado para /order ou outros routers.

## Evidência de produção admitida

Foi recuperado novamente do Supabase o log autenticado exato de **2026-10-15 04:57:10.901 UTC / 00:57:10.901 de Cuiabá**, LAB_V9, código `357b3aaaef1b60414d5e4adf7fa682d8f49a6bfe`, Edge v41. O marcador é emitido somente após as guardas de sessão, BUY observado, registry A/B habilitado, RLS e carteira padrão salva. O arquivo de evidência contém apenas os agregados já sanitizados; sem endereços, assinaturas, mensagens ou segredos.

**Essa coleta real existente foi reavaliada pelo novo critério automático. Não é uma nova simulação nem execução em produção da versão seguinte.** O resultado do avaliador foi `SHADOW_COST_READINESS_VALIDATED`, cinco grupos de prova admitidos e nenhuma pendência de pesquisa.

| Ponto do Preço Executável em pesquisa | Evidência | Estado |
|---|---|---|
| 1 · Acesso Jupiter | Controle autenticado já registrado; BUY e SELL Metis HTTP 200 na amostra | Validado |
| 2 · BUY observado | Guardas da ação verificam evento, usuário/RLS, carteira habilitada e mint | Validado |
| 3 · Saídas indicativas | Marcos anteriores registrados; SELL da amostra vinculado à quantidade mínima do BUY pela guarda do core | Validado em pesquisa |
| 4 · Mensagem e simulação | v0 unsigned, 38 contas, 1083 bytes, dois swaps, simulação sem erro, taxa RPC/VM reconciliada | Validado em pesquisa |
| 5 · Custos e condições da venda | Reservas, mints, pagadores, movimentos e caixa conciliados; mensagem SELL própria com fee/reserva condicionais e inventário bloqueado explícito | **5/5 PESQUISA DE CUSTO/READINESS** |

Valores desta amostra: fee conjunta **8136**, reserva única ATA **6050280**, financiamento de ATAs **7538720**, devolução desse financiamento **2976880**, variação final de ATAs **4561840**, criação e variação de outros endereços financiados **1346200**, débito final do owner **6243275**, restante após rede e deltas dos endereços financiados **327099** lamports. O restante não é lucro; tokens residuais não foram avaliados. Fee própria do SELL isolado **8136** e reserva própria condicional **4536440** lamports; não somar sua fee à fee conjunta.

Trace: 46 instruções internas, onze movimentos conhecidos, dois fechamentos, catorze instruções de eventos opacas preservadas. Zero instruções/grupos/pilhas/identidades inválidos e zero contas com saldo sem atribuição. Pico reconstruído conhecido **17404616** lamports, com outras criações incluídas; não mede escritas diretas intermediárias que se anulem nem garante capital futuro integral. O quadro separado entrada+rede+rent **16058416** não inclui a criação não-ATA e continua rotulado como componentes conhecidos.

## Validador e regressões

Novo `v2-shadow-cost-readiness-gate.mjs`: função pura, sem RPC ou capacidade de operar. Consome o envelope de auditoria produzido pelo servidor, com proveniência atestada exclusivamente dentro da ação autenticada. Não lê nota, inventário, fonte nem prova do body do cliente.

Cinco grupos obrigatórios do quinto ponto:

1. Origem autenticada, versão conhecida das guardas e par de rotas BUY/SELL verificado.
2. Mensagem conjunta dentro dos limites, simulação sem erro, fee coerente e ausência de dupla subtração.
3. Reservas condicionais, pagadores, dimensões, snapshots/época e configurações dos mints verificadas; valores do resumo devem coincidir.
4. Caixa e movimentos da mesma VM, diagnósticos sem divergência e identidades aritméticas exatas em BigInt.
5. Custo próprio do SELL isolado e bloqueio de execução explícito; não aceitar uma suposta simulação bem-sucedida com inventário inicial zero.

Qualquer dado ausente, parcial ou contraditório conserva `SHADOW_COST_READINESS_PENDING`. O retorno com 5/5 identifica o escopo e a data da amostra. A compatibilidade com o log V9 é explícita e limitada àquela versão conhecida; o log V10 exige flags de não negociação explícitas. A nota não converte uma cotação histórica em sinal atual; qualquer venda futura exige nova cotação, estado válido e simulação.

O backend retorna `research_gate` separado dos indicadores legados de execução. `gate_5_of_5='OPEN'` dos módulos antigos e `costsComplete=false` continuam representando seu escopo mais forte de execução/custos integrais; não são autorização para operar. A UI passa a mostrar **“Preço Executável · pesquisa SHADOW: 5/5”** somente com contrato válido, cinco verificações aprovadas e todas as flags de execução false. Amostra incompleta continua 4/5 de pesquisa. A advertência histórica deixa de impor uma nota global: histórico de terceiros é complementar.

**183 testes Jupiter V2 aprovados em 16 arquivos**, zero falhas/cancelamentos, TAP integral por arquivo; sintaxe do dashboard aprovada. Casos novos incluem replay da amostra de produção, origem/versão, limites, fee, rent/mints/época, valores divergentes, trace parcial, SELL hipotético inesperadamente bem-sucedido, custos próprios distintos, flags falsas obrigatórias, proteção de interface e ausência de aceitação de prova do cliente.

## Limites preservados e publicação

Venda isolada permanece bloqueada por inventário real não comprovado na carteira; sua simulação própria falhou e não gera ledger de venda executada. SOL nativo não substitui o token de entrada. /order, fill, inclusão, slippage realizado, lucro e custos futuros integrais não foram comprovados. `execution_proven=false`, `costsComplete=false`, `fillVerified=false`, `approvedForTrading=false`, `actual_paid=false`, `signed=false`, `broadcast=false`. Nenhuma compra, assinatura, envio, override de saldo, credencial ou alteração de RLS/auth.

Publicado no commit de código **`cf78d2c01bcab7a6c629a1b74a710213df856828`**. Edge **v42 ACTIVE**, publicação **2026-10-15 05:36:47.357 UTC / 01:36:47.357 de Cuiabá**, JWT=true e **22 fontes integralmente iguais** ao payload aprovado. GitHub Actions `Pulse SHADOW tests` e `Pulse Phase 1` success nesse SHA; Vercel success. JavaScript público HTTP 200, **179085 bytes**, SHA-256 `cc974fc3118faea8eabc67ba47c69f4e0f842a43182e7b7c31c982cdc2be2c63`, idêntico ao arquivo validado. POST anônimo permanece HTTP 401.

A validação sobre a amostra real V9 está concluída. O novo validador ainda não foi observado em uma **nova** chamada autenticada LAB_V10; deploy, testes, reavaliação da amostra histórica e nova execução de runtime permanecem evidências distintas. Não exigir novo clique do usuário para admitir a evidência já suficiente e auditada. Na próxima coleta normal do painel, `research_gate` será calculado sobre os dados daquela própria rota; se estiverem incompletos, continua pendente. Não fixar 5/5 para toda rota nem reutilizar a amostra histórica como cotação atual ou permissão de negociação.
