# Pulse — excesso real de contas/bytes e busca compacta — 2026-10-14

## Verificar

O teste autenticado informado pelo usuário foi confirmado no logger PULSE_V2_ATOMIC_ROUNDTRIP, source=function_logs, UTC 21:57:12.310 / Cuiabá 17:57:12.310. Estado observado: main 33d673297182f813a776f61ce531d7b603141620, Edge v35 ACTIVE/JWT=true, LAB_V3.

BUY e SELL tiveram HTTP 400 No routes found com maxAccounts=32 e HTTP 200/verificação aprovada com 64. A compilação falhou em ATOMIC_MESSAGE_ACCOUNT_LIMIT: 65 contas únicas (26 estáticas + 39 carregadas), 1560 bytes de wire / 1495 bytes de mensagem, 15 instruções. As **seis ALTs solicitadas passaram na verificação RPC**. Limites do laboratório v0: 64 contas e 1232 bytes. Portanto os dois limites foram excedidos; resolver só uma conta não garante resolver o tamanho. SOL nativo consultado: 0.048658708 SOL. Simulação não iniciada, taxa não medida, nenhuma assinatura/envio.

Esse retorno comprova a causa da tentativa v35. Não atribuir retroativamente os erros genéricos v33/v34 a essa causa.

## Implementar — LAB_V4

- Busca automática dentro de uma única requisição autenticada. Perfis account budget 40, 48, 64, interrompendo no primeiro par cuja mensagem é montada e validada. Novos perfis são permitidos somente para No routes found explícito (HTTP 400) ou limite comprovado de bytes/contas. Auth, rate limit, erro de servidor, rede, contrato, ALT, assinatura ou outros erros interrompem imediatamente.
- Se nenhum perfil couber, pode haver **um** perfil adicional com maxAccounts=48 e um DEX cujo label exato aparece nas rotas verificadas de BUY e SELL tocando o mint pesquisado. Usa o parâmetro documentado dexes, com label validado e case preservado. Todos os passos retornados precisam respeitar o label. Essa restrição **não é prova de rota direta**, pois o mesmo DEX pode ter vários hops. Não se inventa label nem liquidez. Sem label comum comprovado, não há esse retry.
- Máximo quatro perfis/oito GETs de build; prazo de frescor original de 35 segundos preservado. Timeout de cada GET limitado ao tempo restante. BUY/SELL de cada candidato são reconstruídos juntos: **SELL recebe exclusivamente o mínimo da nova compra**. Valor de entrada 0.01 SOL, slippage 100 bps, carteira, mint, JWT/RLS, origem BUY A/B e demais contratos continuam iguais.
- Cada perfil registra status e composição sanitizados. Se todos os candidatos válidos excederem limites, retorna ATOMIC_COMPACT_ROUTES_EXHAUSTED, com a composição do último par verificado e histórico das tentativas, sem simular ou medir taxa. Campos do candidato anterior são limpos quando começa outro perfil.
- Compressão de ALTs compara a ordem original com uma ordem por cobertura de contas elegíveis (exclui signers e programas). Uma tabela que só economizaria uma chave pode ser omitida porque seu overhead excede a economia. Mantém a menor codificação das **mesmas instruções e contas**, sempre usando o estado RPC verificado. Máximo duas compilações por montagem, sem RPC adicional. A compressão não reduz o total de contas únicas nem muda os limites.
- UI informa busca automática, perfil escolhido ou esgotamento. Diagnóstico RPC posterior inclui somente enum fechado, índice de instrução e Custom u32 quando fornecido. Nunca emite logs brutos, exceções, chaves, instruções ou mensagens serializadas.

## Testar

116 testes Jupiter V2 aprovados (Node, reporter TAP, concurrency=1) e dashboard.js válido em node --check. SDK real @solana/web3.js 1.98.4; respostas de provider/RPC são fixtures.

Seis casos novos: troca automática de candidato excedido com novo mínimo BUY→SELL; perfil derivado de DEX comum com até oito GETs; esgotamento e rejeição de escopo DEX não respeitado; parada em auth e limpeza de campos antigos; prazo original de frescor; compressão por cobertura com redução efetiva de bytes e decompilação SDK comprovando as mesmas contas/roles. Casos existentes de limite de bytes e contas continuam bloqueando simulação; a expectativa passa a refletir o esgotamento automático dos perfis. O teste de erro de simulação verifica código sanitizado 6024.

Referências oficiais reconsultadas: Jupiter /swap/v2/build (maxAccounts 1–64, dexes case-sensitive, threshold, raw instructions) e documentação Solana de transações v0. Nenhum endpoint /submit ou /execute, assinatura ou broadcast foi adicionado. Nenhuma mudança em auth, RLS ou schema.

## Publicar e continuar

Publicar código e fontes completas da Edge, mantendo verify_jwt=true; verificar versão, igualdade dos 19 arquivos, CI Phase 1/SHADOW, Vercel e JS público. Reportar SHA/version/checks após confirmação.

**O sucesso das fixtures não comprova que o token do usuário já coube ou foi simulado na nova versão.** O próximo retorno da sessão autenticada confirma o resultado da busca compacta em produção. Mesmo sucesso na simulação conjunta não comprova standalone SELL /order, inventário persistido, custos integrais, fill ou lucro.

Fase 1 — Preço Executável continua **4/5**; ponto 5 em andamento. **0/5 fases principais concluídas.** costsComplete, fillVerified, approvedForTrading, executable, signed e broadcast permanecem false. SHADOW ONLY.
