# Pulse — duas rotas verificadas, montagem bloqueada — 2026-10-14

## Evidência recebida

O usuário enviou o resultado autenticado do laboratório: ATOMIC_MESSAGE_OR_LOOKUPS_UNVERIFIED, SOL nativo 0.048658708 SOL, duas rotas verificadas, mensagem não montada, simulação NOT_ATTEMPTED e taxa não medida. Nenhuma assinatura, envio ou débito real.

Verificação de produção: main 4b4226b2011ca464ffe2d658af0ee3b2efcb1f06, Edge pulse-independent-quote v34 ACTIVE, verify_jwt=true, 19 arquivos.

Logs console pesquisados sem filtro incorreto de fonte, janela iniciada em UTC 21:15:

| Horário Cuiabá | Logger / versão | Resultado |
|---|---|---|
| 17:28:41.919 | PULSE_V2_ATOMIC_ROUNDTRIP / LAB_V2 | ATOMIC_BUILD_INSTRUCTIONS_UNVERIFIED; BUY 32→400 No routes found, BUY 64→200, mas instruções não validadas |
| 17:29:25.106 | PULSE_V2_ATOMIC_ROUNDTRIP / LAB_V2 | ATOMIC_MESSAGE_OR_LOOKUPS_UNVERIFIED; BUY e SELL 32→400 No routes found, ambos 64→200 e validados |

O segundo teste confirma que o fallback anterior resolveu a ausência de rota para as condições iniciais desta tentativa. Não transforma /build em /order, nem prova liquidez de qualquer token ou causa dos testes v33. O estágio seguinte que falhou é a compilação da mensagem conjunta. A exceção específica v34 foi descartada por um catch genérico; **não foi possível recuperar qual guard ou chamada de SDK originou essa exceção**. O saldo SOL não foi o guard que interrompeu essa tentativa.

## Alterações LAB_V3

- Corrigido o guard que equiparava posições de account metas a contas únicas: metas podem repetir a mesma chave. Até 256 posições são aceitas por instrução; a mensagem compilada continua limitada a 64 contas únicas, 64 instruções e 1232 bytes. Assinatura/pagador, pares, valores, programa Jupiter e demais guardas permanecem.
- Mapeamentos da mesma ALT podem ter prefixos compatíveis quando a tabela cresce entre as duas consultas. O prefixo comum deve coincidir por índice e o prefixo mais longo é conferido contra a conta RPC. Não se cria uma união/reordenação de endereços. Conflitos verdadeiros continuam bloqueados.
- ALTs verificadas por owner, layout SDK, conteúdo e estado ativo. Slot de extensão igual ou posterior ao snapshot RPC é conservadoramente bloqueado (estado não comprovado para esse snapshot); não se inventa estado ativo a partir do provider. Cache somente dentro da requisição, reutilizado na segunda compilação.
- Tamanho exato da mensagem v0 e do wire calculado antes de serializar: o SDK possui buffer fixo e antes podia lançar exceção de tamanho antes do nosso guard. Contagem e tamanho são conferidos com os bytes reais quando a mensagem cabe.
- Exceções internas passam por enum fechado. RPC da ALT, owner, layout, conteúdo, conflito, estado, ATA repetida não idempotente, limite de contas, limite de bytes e SDK têm diagnósticos separados. Erros externos/desconhecidos continuam desconhecidos. Nunca se emitem mensagem, stack, chaves, mapas, dados de instruções ou transações.
- Resultado e logger recebem failed_stage, compiler_status e composição numérica sanitizada. A interface reconhece que BUY/SELL do provider já passaram com HTTP 200 quando a falha é local, exibe contas únicas e bytes/limites se medidos. Falhas de simulação também informam inicial/final, sem avançar gates.

Essas correções foram demonstradas em fixtures e SDK real. **Não atribuir retroativamente o erro real a limite de contas, bytes ou ALT, nem afirmar que a montagem do token do usuário já passou.** O novo retorno autenticado é necessário para comprovar a causa/resultado desse caminho em produção.

## Verificação

110 testes Jupiter V2 aprovados com `node --test --test-concurrency=1 --test-reporter=tap pulse/shadow-v2-*.test.mjs`; dashboard.js validado com node --check. Sete casos adicionais cobrem metas repetidas, prefixo de ALT estendido, falhas distintas de ALT, tamanho antes da serialização, limite de contas com compressão, sanitização/falha na compilação final e texto de diagnóstico na UI. O SDK é @solana/web3.js 1.98.4 fixado; respostas Jupiter/RPC desses testes são fixtures.

Referências verificadas: documentação oficial Jupiter /build (Metis/instruções/ALTs), Solana transactions (v0 64 contas/1232 bytes), SDK pinado MessageAccountKeys.compileInstructions e MessageV0.serialize. Changelog Supabase consultado; alteração TLS CBC não muda o contrato deste handler. Nenhuma alteração de autenticação, RLS ou schema.

## Continuidade

Fase 1 — Preço Executável segue **4/5**; custos integrais + SELL/executabilidade em andamento. **0/5 fases principais fechadas.** Mesmo uma simulação encadeada futura sem erro não fecha standalone SELL /order, inventário persistido, rent completo, fill ou lucro. SHADOW ONLY; costsComplete, fillVerified, approvedForTrading, executable, signed e broadcast continuam false.

Próximo alvo: observar o diagnóstico LAB_V3 na sessão autenticada e resolver a causa sustentada pelo resultado, sem repetir o BUY antigo, pedir depósito ou realizar operação. SHA final, versão Edge e checks são confirmados após publicação.
