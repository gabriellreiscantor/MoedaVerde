# Pulse — pesquisa ampliada de inventário e mensagem SELL — 2026-10-14

## 1. Verificar

Base viva: main `eecd1343475375e468e6495c52e7e0f39e6440de`, tree `056dacaee292e83cdb8815890b76c5d2bd4003d9`. Supabase `pulse-independent-quote` v30 ACTIVE, verify_jwt=true, 15 arquivos; CI Phase 1/SHADOW e Vercel success nesse SHA. Nenhuma execução autenticada dos novos loggers v30 apareceu na consulta feita nesta entrega. Não confundir conteúdo publicado com runtime do endpoint.

A pesquisa anterior consultava somente o token SELL mais recente. Foi ampliada com duas leituras públicas Solana `getTokenAccountsByOwner`, jsonParsed/confirmed, filtrando SPL Token tradicional e Token-2022. Carteira pública de pesquisa padrão obtida no banco autorizado; não foram consultadas chaves privadas ou credenciais.

Evidência real, processada localmente pelo novo classificador:

| Campo | Resultado |
|---|---|
| Leitura SPL tradicional | slot 456752448, 1 conta, saldo atômico 0 |
| Leitura Token-2022 | slot 456752479, 0 contas |
| Contas com saldo positivo | 0 |
| Mints observados considerados | 12, dos 200 eventos pumpdev BUY/SELL recentes na pesquisa operacional autorizada |
| Inventários elegíveis | 0 |
| Diagnóstico | SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY |

Esses são snapshots de saldo, não prova de controle de chave, estado futuro ou capacidade de execução. O endpoint usa sua própria seleção limitada a eventos SELL RLS (não necessariamente o mesmo denominador de 12 no próximo request). Não generalizar a seleção de eventos para todos os tokens de mercado. As duas leituras de contas retornaram integralmente dentro dos limites; inventário positivo não foi encontrado em nenhuma família SPL consultada. SOL nativo é distinto de token inventory.

## 2. Implementar

- `v2-sell-inventory-research.mjs`: descoberta read-only nas duas famílias, limite de 64 contas por programa, até 64 mints observados, slots comparáveis e frescor limitado. Usa owner/mint/state/amounts/program verificados. Dados incompletos, carteira alheia, duplicatas, limites excedidos e contas congeladas permanecem bloqueios. Mints/contas são internos; a resposta pública traz apenas contagens, status e slots.
- `audit_jupiter_v2_sell_readiness`: pesquisa até 200 eventos SELL autorizados com JWT/user_id/RLS e até 64 pares, em vez de apenas o último mint; procura inventário elegível no conjunto. Nenhuma posição de outra carteira é tratada como nossa.
- Nova ação autenticada `preview_jupiter_v2_sell_transaction`, research_only=true, utilizando somente carteira pública de pesquisa padrão salva e um mint observado elegível. Reconsulta saldo desse token antes de qualquer requisição de ordem. Saldo zero/desconhecido/congelado não alcança Jupiter.
- `v2-sell-transaction-research.mjs`: quantidade derivada do nosso inventário observado; GET Jupiter V2 /order token→SOL, com taker público. Verifica carteira, input/output, ExactIn, quantidade, min-out, slippage até 500 bps, versão e contrato de erro por router. Não usa montante de venda da whale para criar saldo hipotético.
- Decodificação com o SDK já fixado no projeto: v0, header, carteira de pesquisa signatária e todas as assinaturas zeradas. Mensagens com assinatura pré-existente ou autoridade divergente são bloqueadas. Bytes e IDs não são devolvidos ou registrados.
- Quando uma mensagem sem assinatura for realmente preparada: RPC allowlist `getFeeForMessage`, `simulateTransaction(sigVerify=false, replaceRecentBlockhash=true)`, `getBalance`. Auditoria de rede/prioridade reutiliza ComputeBudget; cobertura do saldo SOL é somente da taxa de rede, sem prometer rent ou outros débitos.
- Rent/ATA, extensions/transfer fee, tips, inclusão e slippage de fill permanecem explicitamente faltantes. Mesmo simulação sem erro mantém costsComplete=false, executable=false, fillVerified=false, approvedForTrading=false, trade_executed=false, gate OPEN.
- Interface atual de Resultados exibe a pesquisa ampliada. A prévia SELL é consultada somente se houver inventário elegível; não reexecuta o BUY e não altera o design.

## 3. Testar e publicar

79 testes locais Jupiter V2 aprovados, incluindo 11 novos testes de descoberta, bloqueio antes do builder, invariantes de ordem/mensagem, taxas/prioridade, simulação falha, buffer de rede e sanitização. Os cenários com mensagem preparada usaram fixtures; não são evidência de Jupiter SELL real. Regressões anteriores de BUY/ATA passaram.

Os resultados reais acima são de RPC público com replay local sanitizado, e não de uma invocação autenticada de Edge. Por falta de inventário positivo, nenhuma mensagem SELL ou taxa específica da carteira foi medida nesta entrega. A publicação mantém JWT e todas as dependências; o SHA de implementação e a versão ativa são reportados após verificação. Este checkpoint pertence ao commit da implementação.

## 4. Registrar e reportar

FASE 1: 4/5 pontos internos validados; o quinto está em andamento. 0/5 fases principais concluídas. Os cinco subpontos oficiais permanecem: acesso/rota controle; BUY observado; duas saídas indicativas; Jupiter V2; custos integrais + SELL/executabilidade.

| Gate SELL | Estado nesta entrega |
|---|---|
| Inventário elegível | não encontrado nos snapshots |
| Ordem Jupiter própria | NOT_REQUESTED, bloqueada antes do provider |
| Mensagem real / fee real de mensagem | NOT_BUILT / NOT_AVAILABLE |
| Simulação SELL real | NOT_ATTEMPTED |
| Custos próprios completos / fill | false / false |
| LIVE / assinatura / broadcast | false / false / false |

Próxima prova: runtime autenticado da pesquisa publicada e, quando houver inventário elegível já existente, ordem/mensagem SELL sem assinatura com fee e simulação reais. Não solicitar novamente os testes de compra, não pedir depósito/compra para forçar a prova e não fechar 5/5 com histórico de outra carteira ou mocks.

Contratos reconsultados: https://developers.jup.ag/docs/api-reference/swap/order ; https://solana.com/docs/rpc/http/gettokenaccountsbyowner ; https://solana.com/docs/rpc/http/getfeeformessage ; https://solana.com/docs/rpc/http/simulatetransaction .
