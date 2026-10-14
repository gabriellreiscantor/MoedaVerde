# Pulse — teste manual recebido, rejeição de build e diagnóstico — 2026-10-14

## 1. Verificar

O usuário informou que executou o teste encadeado com categoria B às 05h de Cuiabá. A investigação confirmou main `9e24037cbb16d49e38b99282dc3dc8437966aa90`, Edge `pulse-independent-quote` v33 ACTIVE/JWT=true, 19 arquivos.

**Correção da investigação:** mensagens console estão em `source=function_logs`. Consultas anteriores filtravam `function_edge_logs`, que contém outro tipo de telemetria. Essa filtragem gerou resultados vazios apesar da execução real. Não solicitar que o usuário repita o teste como se não o tivesse realizado.

Consultas read-only no período UTC 08:45 até a investigação atual, sem filtrar a fonte antes de descobri-la:

| Runtime confirmado | Horário Cuiabá | Resultado |
|---|---|---|
| PULSE_V2_ATOMIC_ROUNDTRIP | 05:01:16.706 | V2_ROUTE_OR_INPUT_REJECTED |
| PULSE_V2_ATOMIC_ROUNDTRIP | 05:06:03.293 | V2_ROUTE_OR_INPUT_REJECTED |

Ambos: builds_verified=0, message_built=false, simulation=NOT_ATTEMPTED, fee_lamports=null, signed=false, broadcast=false, costsComplete=false. Pelo fluxo v33, isso corresponde à primeira requisição BUY /build, depois do preflight de SOL/inventário, e antes do SELL. O código antigo agrupava HTTP 400/404/422 nesse status e não persistia o HTTP individual ou o corpo de erro. **A causa exata da rejeição antiga não foi recuperada.** Não atribuir automaticamente a saldo SOL, liquidez do token ou limite de contas.

Evidência complementar no mesmo intervalo: às 05:01:16.512, SELL readiness confirmou SOL nativo observado, ambas as leituras de programas completas, 1 conta SPL, zero saldo positivo, 14 mints e zero elegíveis. Às 05:05:52.225, um logger separado /order quote-only informou BUY_AND_SELL_INDICATIVE, Metis nos dois lados. Não há identificadores nos logs sanitizados para provar que essa quote era do mesmo mint da tentativa /build. Nenhuma dessas observações é fill ou venda própria.

## 2. Implementar

- Laboratório V2 registra por tentativa: etapa BUY/SELL, maxAccounts, status, HTTP e motivo em enum fechado. Interface mostra etapa bloqueada, HTTP e classificação.
- Corpos HTTP de erro são lidos com limite de 4 KiB; não são devolvidos ou gravados. Motivos não reconhecidos permanecem UNVERIFIED_ERROR_BODY. Endereços, API keys, JWTs, URLs privadas, instruções e mensagens do provider não são emitidos.
- Somente HTTP 400 com texto explícito No routes found permite uma tentativa adicional com maxAccounts=64, após a tentativa de 32, para o mesmo owner/mint/amount. Máximo duas chamadas por etapa. Esse caso significa ausência de rota para aquelas condições, sem afirmar que o token não tem liquidez.
- Auth, rate limit, erro de servidor, parâmetros inválidos, fundos rejeitados, HTTP ambíguo e contrato inválido não são repetidos automaticamente. O orçamento temporal original permanece.
- O compilador ainda exige no máximo 64 contas/instruções, 1232 bytes, assinatura zerada, proprietário/pagador correto, programa e ALTs verificados. O limite de pesquisa 64 da rota não remove limites da mensagem. Fallback e diagnóstico não fecham o gate nem mudam /order.

## 3. Testar e publicar

103 testes locais Jupiter V2 aprovados, incluindo cinco casos adicionais: fallback explícito 32→64 por etapa; persistência do bloqueio e HTTP; ausência de retry para outras falhas; sanitização; corpos grandes/malformados. O compilador continua testado com o SDK real fixado; respostas Jupiter/RPC dos testes são fixtures.

O retorno antigo de produção foi confirmado por logs reais; a causa HTTP detalhada antiga permanece desconhecida. O novo diagnóstico/fallback precisa de retorno autenticado posterior à publicação para se tornar evidência de provider real. Nenhuma taxa nova, build aprovado ou simulação real foi inventada. SHA final, Edge/JWT e CI/Vercel serão reportados depois da verificação.

## 4. Registrar e reportar

Fase 1 segue 4/5; ponto 5/5 em andamento. 0/5 fases principais fechadas. O usuário fez o teste; o obstáculo confirmado foi rejeição na montagem da primeira etapa /build, não ausência de clique nem uma venda simulada bem-sucedida.

Próximo alvo: observar HTTP/classificação do laboratório V2, resolver o bloqueio sustentado por esse resultado e avançar na mensagem/custos/simulação. Quando consultar console, usar function_logs ou buscar o logger sem restringir fonte antes da descoberta. Não repetir o BUY antigo, pedir depósito, assinar ou enviar transações.

Referência reconsultada: https://developers.jup.ag/docs/api-reference/swap/build (maxAccounts 1–64; padrão 64; No routes found pode depender das condições da requisição).
