# Pulse — auditoria SELL e preflight de inventário — 2026-10-14

## 1. Verificar

- Base viva revalidada: `40ef98abdb2f88bc329f7e29a422ea6b115319f4`, main.
- Supabase `orobapuvftxknyxtouks`, `pulse-independent-quote` v29 ACTIVE, verify_jwt=true. Os 14 arquivos publicados eram idênticos ao GitHub.
- CI Pulse Phase 1 e Pulse SHADOW tests aprovados; contexto Vercel success nesse SHA.
- Log real de 2026-10-14 06:31:24.069 UTC: PULSE_HISTORICAL_SELL_READ_ONLY, 4 candidatos, 2 reduções, broadcast=false. O log v29 não incluía taxas/classificações; não reconstruir esses números por suposição.
- Auditoria operacional independente: quatro candidatos selecionados dos 20 SELLs pumpdev recentes vinculados ao usuário da carteira de pesquisa padrão. Consultas públicas Solana getTransaction, confirmadas, somente leitura. Não se trata de uma nova invocação autenticada do endpoint pelo navegador.
- Resultado dessas leituras, reprocessadas pelo módulo corrigido: 2 reduções com cobertura completa, taxas históricas 90.000 e 255.000 lamports; 1 erro JSON-RPC; 1 carteira não confirmada como signatária. Meta.fee é taxa de rede da transação antiga inteira, não decomposição de priority/tips/DEX nem estimativa da saída Jupiter da OKX.
- getTokenAccountsByOwner da carteira de pesquisa para o mint do SELL mais recente retornou lista vazia no slot 456744445: saldo desse token = 0. Não generalizar para outros tokens nem confundir endereço público salvo com controle da chave. getBalance também respondeu, mas não prova solvência de uma mensagem SELL inexistente.

## 2. Implementar

- Reproduzidos dois bugs com testes vermelhos: interseção parcial de contas podia ocultar crédito numa conta nova; linhas duplicadas/malformadas podiam ser ignoradas.
- Agora o delta exige cobertura completa dos mesmos índices owner+mint, sem duplicatas ou dados inválidos. Conta nova/fechada/ausente permanece inconclusiva. Transferência/burn não é comprovante independente de contraprestação de swap; `swap_consideration_verified=false`.
- Transporte RPC distingue rate limit, erro HTTP, erro JSON-RPC, timeout, resposta inválida e transação não disponível. Erros não são taxas zero.
- Logs históricos incluem versão, classificações e intervalo de taxas sanitizados, sem endereços, assinaturas, mints ou payloads.
- Nova ação `audit_jupiter_v2_sell_readiness`, research_only=true: mesma autenticação e RLS; usa somente carteira de pesquisa padrão salva e mint de evento SELL autorizado. Faz preflight read-only; saldo desconhecido, vazio, malformado ou congelado bloqueia. Até 32 contas; amounts uint64; consulta limitada à amostra mais recente, não ao portfólio inteiro.
- Havendo inventário observado, pode solicitar quote-only Jupiter V2 ExactIn sem taker; nenhum builder/assinador/broadcast. Cobertura de custo permanece parcial, taxa específica permanece null. Token-2022 sinaliza necessidade de auditoria de extensões.
- Interface existente de Resultados recebe o diagnóstico após histórico, uma vez por sessão. Sem redesenho, novo BUY, depósitos ou operação real.

## 3. Testar e publicar

- 68 testes locais `node --test pulse/shadow-v2-*.test.mjs` aprovados, incluindo regressões de compra/ATA e 15 testes dos módulos históricos/readiness.
- Leitura RPC real e replay local são distintos de teste mockado e de runtime do novo endpoint autenticado. O caminho de quote com saldo positivo foi testado com fixtures; não foi observado em provider real nesta entrega porque o inventário da amostra é zero.
- Publicação deve manter todos os arquivos e verify_jwt=true. Esta é a documentação no commit de implementação; o SHA definitivo, resultado de CI, versão Edge e Vercel são reportados após publicação. Não afirmar que esse novo endpoint já rodou em sessão de usuário apenas por estar ACTIVE.

## 4. Registrar e decidir

| Item | Evidência / estado |
|---|---|
| Histórico | 4 candidatos, 2 reduções verificadas, taxas 90.000–255.000 lamports |
| Carteira de pesquisa, token amostrado | saldo RPC zero; SELL_BLOCKED_NO_TOKEN_INVENTORY |
| Rota Jupiter SELL nessa pesquisa | NOT_REQUESTED, inventário zero |
| Mensagem / taxa / simulação SELL | NOT_BUILT / NOT_AVAILABLE / NOT_ATTEMPTED |
| Cobertura de custos | MISSING para SELL próprio |
| Fill / aprovação / trade executado | false / false / false |
| Roadmap | 0/5 fases; Fase 1, 4/5; gate 5/5 OPEN |

Próximo trabalho: validação autenticada do diagnóstico publicado quando houver sessão autorizada; ampliar seleção de amostra/inventário sem comprar tokens; somente quando existir inventário elegível, pesquisar mensagem SELL sem assinatura, fee/priority, ATA/rent, extensões e simulação. Não fechar o gate com quote-only ou histórico de outra carteira. Não repetir a simulação BUY.

Contratos reconsultados: https://developers.jup.ag/docs/api-reference/swap/order (ExactIn; sem taker = sem transação); https://solana.com/docs/rpc/http/gettokenaccountsbyowner; https://solana.com/docs/rpc/http/gettransaction; documentação Supabase Securing Edge Functions via MCP. Changelog Supabase consultado; mudança TLS anunciada não exige alteração no fluxo fetch atual.
