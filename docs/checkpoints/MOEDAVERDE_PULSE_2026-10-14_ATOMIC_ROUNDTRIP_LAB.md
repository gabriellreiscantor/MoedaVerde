# Pulse — laboratório encadeado Jupiter V2 — 2026-10-14

## 1. Verificar

O usuário confirmou continuar o teste SOL → token → SOL, usando o token de um BUY observado de carteira monitorada. Somente pesquisa SHADOW; nenhuma compra, assinatura ou movimentação real autorizada.

Base revalidada: main `bfd05dbc63d2993bb6d5e1d9e2aeaacf6eace727`, tree `79bb9a5a6193e7039766f019928ae28235787459`; `pulse-independent-quote` v32 ACTIVE, verify_jwt=true, 17 arquivos. Não há AGENTS.md na árvore consultada. O checkpoint anterior comprovou 0,048658708 SOL nativo no slot 456764288, separado de inventário de tokens zerado. Esse saldo não foi tratado como saldo de memecoin, nem como saldo futuro garantido.

Consulta atual por usuário ao registro habilitado e eventos pumpdev: 58 BUYs de carteiras categoria B, último received_ts 2026-10-14 06:15:17.217 UTC. Isso é histórico de eventos; não prova streaming contínuo, oportunidade atual ou rentabilidade dos big players. Nenhuma carteira C foi promovida.

Documentação Jupiter reconsultada: /swap/v2/build devolve instruções para composição e usa Metis. É diferente de /order, que usa o Meta-Aggregator e tem regras de taxas/execução próprias. A Solana permite simulateTransaction com sigVerify=false e sem broadcast. A hipótese investigada é financiar a etapa SELL por um BUY anterior dentro da mesma mensagem simulada; não criar saldo na carteira ou substituir uma venda independente.

## 2. Implementar

- Nova ação `preview_jupiter_v2_atomic_roundtrip`, research_only=true, stake de laboratório fixo de 0,01 SOL. Autenticação Supabase, /auth/v1/user, eventos BUY pumpdev por user_id/wallet/mint, assinatura registrada e timestamp válido; registro deve estar habilitado e ser A/B. C permanece observe-only.
- Taker vem exclusivamente da carteira de laboratório padrão salva pelo usuário. Chaves privadas, credenciais de carteira, saldos, instruções e endereços RPC enviados pelo cliente não são aceitos. A carteira observada não é usada como nossa carteira.
- Preflight reconsulta SOL e inventário específico do token. Este laboratório exige inventário inicial de token comprovadamente zero. Se houver saldo real, indica o fluxo existente de pesquisa SELL independente; falha RPC é desconhecida, não zero.
- Dois GET /build: BUY 10.000.000 lamports; SELL usa a quantidade mínima do BUY. ExactIn, slippage 100 bps, transactionVersion=0, maxAccounts=32, sem tip ou feeAccount. Contratos de rota, montantes, instruções, programa Jupiter, signatários, blockhash, lookup tables e prioridade são validados.
- O compilador usa o mesmo SDK 1.98.4 do backend. ALTs são lidas por getMultipleAccounts, com dono/layout/conteúdo verificados, sem inventar contas a partir da resposta Jupiter. Rejeita terceiros signatários, conflitos de ALT, criação ATA repetida não idempotente, mais de 64 contas/instruções e mais de 1232 bytes.
- Compõe as duas etapas e seus setups/cleanups em uma única mensagem v0. Simula sem assinatura com limite CU máximo; recompila com buffer de 20% sobre CU consumidas e simula novamente. getFeeForMessage é aplicado à mensagem final; rede/prioridade são reconciliadas com o ComputeBudget, sem confundir CU consumidas com limite solicitado.
- Resposta sanitizada informa custos parciais da mensagem conjunta. Rent/contas, transfer fees, custos do /order e SELL separado permanecem explicitamente não comprovados. Nenhum byte de transação, chave, assinatura ou endereço é divulgado nos relatórios ou logs.
- Resultados preserva o layout e adiciona o laboratório com consulta automática uma vez por sessão quando o BUY selecionado A/B e a carteira padrão estiverem carregados para o mesmo usuário. Troca de token ou usuário invalida a resposta anterior. Botão próprio permite reteste; não chama a prévia BUY antiga.

## 3. Testar e publicar

98 testes locais Jupiter V2 aprovados; 14 novos testes cobrem montagem com SDK real fixado, mints/montantes/thresholds/versão inválidos, saldo desconhecido/baixo, inventário existente, RPC/HTTP/staleness, custos irreconciliáveis, ALTs válidas/invalidas e cache, mensagens grandes, autoridade e automação da UI. node --check aprovou dashboard.js e os módulos novos; HTML sem IDs duplicados.

O SDK Solana foi adicionado como devDependency fixa 1.98.4 para esses testes, com package-lock.json. Todas as URLs de dependências do lock são registry.npmjs.org. Não altera a versão do SDK da Edge nem introduz um executor de ordens.

**Os builds e retornos de simulateTransaction nos testes são fixtures.** O compilador/serializador é real, mas isso não é evidência de rota, simulação ou taxa Jupiter/RPC reais da carteira. Sem sessão autenticada disponível no executor, o teste será disparado pela UI protegida ao abrir Resultados. SHA final, Edge ACTIVE/JWT, CI, Vercel, conteúdo publicado e presença de runtime devem ser reportados após a verificação.

## 4. Registrar e reportar

Fase 1 permanece 4/5 subpontos, com o quinto em andamento; 0/5 fases principais fechadas. Mesmo `ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR` significa somente dois swaps em uma mensagem simulada, com custo parcial da mensagem conjunta. Não equivale ao SELL independente /order, tokens persistidos, execução futura, fill ou P&L.

Invariantes: gate_5_of_5=OPEN, standalone_sell_verified=false, order_meta_aggregator_costs_verified=false, token_inventory_persisted=false, costsComplete=false, fillVerified=false, approvedForTrading=false, trade_executed=false, signed=false, broadcast=false.

Próxima prova: consultar o logger PULSE_V2_ATOMIC_ROUNDTRIP depois de uma invocação autenticada, conferir os contratos do provider real e classificar o resultado, inclusive eventuais bloqueios de build, contas, tamanho, RPC ou rota. Se passar, auditar reservas e componentes ainda ausentes da mensagem conjunta, mantendo a pesquisa SELL independente separada. Não repetir o botão antigo de BUY nem pedir depósito para forçar um resultado.

Fontes: https://developers.jup.ag/docs/api-reference/swap/build ; https://developers.jup.ag/docs/swap/build/index ; https://developers.jup.ag/docs/swap/build/common-instructions ; https://solana.com/docs/rpc/http/simulatetransaction .
