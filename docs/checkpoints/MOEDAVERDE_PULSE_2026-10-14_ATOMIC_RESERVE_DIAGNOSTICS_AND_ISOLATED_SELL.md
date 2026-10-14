# Pulse — reservas verificáveis e taxa da mensagem SELL isolada — 2026-10-14

## Estado comprovado antes da alteração

Preço Executável permanece **4/5**, trabalhando no quinto ponto (custos e condições de SELL). Não confundir com a contagem das fases gerais do projeto. Os quatro pontos anteriores continuam comprovados; não solicitar novamente o antigo teste de BUY.

Base reverificada: main `8ba4508c748104022e5f355cbcf22af2e3a103b9`, Edge v37 ACTIVE, JWT=true, 20 fontes. A simulação real registrada em 2026-10-14 23:04:07.027 UTC (19:04:07 de Cuiabá) comprovou 47 contas, 1198 bytes, dois swaps e taxa conjunta estimada de 6311 lamports. A coleta LAB_V5 retornou `ATOMIC_COST_SCOPE_PARTIAL`, reserva/pico/retido não verificados e `SIMULATION_ACCOUNTS_PARTIAL`; configuração de transfer fee verificada para os quatro mints declarados da rota. Não havia diagnóstico suficiente para atribuir uma causa específica à reserva ausente.

Uma inspeção RPC pública adicional, somente leitura, confirmou respostas de rent para 165 bytes (1488440 lamports) e 170 bytes (1513840 lamports). Quatro mints recentes de BUYs A/B do usuário eram Token-2022, com extensões de metadata e dimensão de ATA derivada de 170 bytes; seus ATAs e o ATA WSOL estavam ausentes no snapshot consultado. Esses candidatos **não foram correlacionados à mensagem exata das 19:04**, portanto esses valores não são apresentados como reserva integral daquela mensagem nem como prova de inventário de toda a carteira. Um batch público recebeu HTTP 429; não foi repetido em loop. Nenhuma chave privada, segredo de servidor, token de sessão ou assinatura foi consultado.

## Alteração — LAB_V6 / ATOMIC_COST_RESEARCH_V2

- O pagador de ATA é atribuído ao usuário a partir das chaves signatárias do **header compilado** e da identidade do pagador. O flag bruto `isSigner` de cada instrução não representa sozinho os privilégios globais da mensagem. Duplicatas com flags locais diferentes deixam de produzir uma falsa pendência. Sem essa prova de autoridade, a atribuição continua bloqueada.
- Conta ausente é `null` ou uma conta estritamente vazia: System Program, não executável, zero lamports e base64 vazio. Isso vale para o snapshot condicional e o poststate da VM. Uma conta de sistema com saldo positivo, dados, programa diferente ou identidade de token inválida continua desconhecida; não vira ausência/zero.
- Diagnóstico agregado de instruções ATA não resolvidas, PDA, leitura RPC/HTTP, contas inválidas, pagadores não confirmados, layout/dimensão de mints e rent por dimensão. Erros são códigos numéricos e enums fixos. Sem endereços, bytes de mensagem, texto de erro, URLs privadas ou payloads. Falhas HTTP do RPC são preservadas separadamente de códigos JSON-RPC.
- As correções cobrem casos reais de código comprovados por regressões. **Não atribuir retroativamente a falha das 19:04 a um desses casos sem uma nova coleta com o diagnóstico.**

## Mensagem SELL isolada — escopo exato

O adapter interno do SDK agora pode compilar somente o build SELL Metis já verificado e selecionado. O caminho normal continua exigindo dois swaps, mesmo se um caller tentar passar `singleSell`; não há novo parâmetro/ação pública para trocar esse comportamento.

Depois dos gates originais da mensagem conjunta, a pesquisa opcional compila essa mensagem isolada com assinaturas zero, mede sua própria taxa por `getFeeForMessage` e solicita sua própria simulação, em paralelo à auditoria de reservas. Não faz outro GET ao Jupiter. Usa o preço de CU do build SELL e, explicitamente, o limite de CU medido da mensagem conjunta: isso permite verificar a taxa de rede dessa mensagem concreta, mas **não é uma medição de CU de uma venda separada concluída**, nem uma cotação /order.

O montante vem do mínimo da compra cotada; não representa tokens persistidos na carteira. O inventário inicial zero continua `BLOCKED_NO_ONCHAIN_TOKEN_INVENTORY`. Não há override de saldo, assinatura, envio, fill ou compra para fabricar inventário. Uma simulação inesperadamente bem-sucedida gera `ISOLATED_SELL_INVENTORY_SNAPSHOTS_REQUIRE_REVIEW`, nunca aprovação. Uma simulação falha não fornece CU como se fosse uma venda concluída. Falha de adapter/compilação/RPC nessa pesquisa não apaga o sucesso já comprovado da mensagem conjunta.

As taxas são separadas: taxa conjunta e taxa de rede/prioridade da mensagem SELL Metis isolada. Não somar a taxa isolada à taxa conjunta como se ambas fossem pagas no mesmo teste. Rent da venda isolada, custos do meta-agregador /order e custo integral de uma venda futura continuam fora dessa estimativa. A guarda original de saldo real do módulo SELL /order permanece ativa.

## Validação e publicação

**142 testes Jupiter V2 aprovados**, Node TAP com concurrency=1; `node --check pulse/dashboard.js` aprovado. SDK real fixado em `@solana/web3.js` 1.98.4; respostas do provider/RPC dos testes são fixtures. Regressões adicionais cobrem privilégios globais de signatário, contas fechadas, conta de sistema com saldo, diagnóstico sanitizado/HTTP 429, taxa isolada diferente da conjunta, inventário zero, falha de compilação/RPC, simulação inesperada, limites do adapter e apresentação na UI.

Fontes primárias conferidas: código oficial Solana Token-2022 e Associated Token Account, documentação Solana `simulateTransaction` e Jupiter `/order`. Nenhuma alteração de dependência, schema, autenticação, RLS ou operação financeira.

Código publicado em main no commit `362f001cf47044f6b6f3e9cbba4f97a56b8b3339`. Edge **v38 ACTIVE**, publicada às 23:25:21.963 UTC (19:25:21 de Cuiabá), com JWT=true e igualdade integral das 20 fontes conferida. GitHub Actions `Pulse Phase 1` e `Pulse SHADOW tests` concluídos com sucesso nesse SHA; Vercel com status success. JS público HTTP 200, 174336 bytes, idêntico ao arquivo validado; SHA-256 `63883c9749d618bfbd30d0de28091bfd9f54b33b2b460822dccdfe15a8fd42a1`. Chamada anônima rejeitada com HTTP 401.

A consulta pontual de logs de função entre a publicação e 23:26:00 UTC não retornou registros. Isso não prova ausência de interação do usuário e não substitui uma coleta protegida pela sessão. A coleta adicional usa a sessão autenticada existente ao atualizar Resultados; não requer repetir o antigo botão de BUY. Código/testes/publicação não são prova de novos valores de produção: a primeira coleta LAB_V6 ainda precisa ser observada.

Custos de criação/funding/refund apenas via CPI e débitos de rota não são integralmente reconciliados. Nenhum gate é redefinido para ocultar esses limites. `costsComplete=false`, `standalone_sell_verified=false`, `approvedForTrading=false`, `signed=false`, `broadcast=false`; quinto ponto aberto até a evidência necessária.
