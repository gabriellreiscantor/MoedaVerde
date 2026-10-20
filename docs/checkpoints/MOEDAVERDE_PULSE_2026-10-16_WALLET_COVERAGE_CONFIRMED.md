# Pulse — seis carteiras simultâneas e persistência verificadas

**Atualização posterior:** Captura Contínua avançou para 3/5 em 19/10, com recuperação/lease implantados. Ver [checkpoint atual](MOEDAVERDE_PULSE_2026-10-19_DURABLE_RECOVERY.md). Este registro preserva a validação de 16/10.

## Resultado oficial — 16/10/2026, 16:53 America/Cuiaba

**Fase 2/5, Captura Contínua: 2/5 blocos concluídos.** Serviço permanente e cobertura/subscriptions estão validados. O servidor PumpDev autenticou a conta gratuita, confirmou as seis carteiras simultaneamente e o banco confirmou novos eventos/sinais correspondentes. SHADOW somente; categoria C permanece OBSERVE_ONLY.

| Bloco da Captura Contínua | Estado |
|---|---|
| 1 — Serviço permanente | Concluído; uma réplica online no Railway |
| 2 — Cobertura/subscriptions | Concluído; 6/6 simultâneas confirmadas pelo servidor |
| 3 — Resiliência, recuperação e lease | Pendente |
| 4 — Integridade, filas, gaps e P50/P95 | Pendente |
| 5 — Piloto medido de 24h e falhas | Pendente |

Preço Executável permanece 5/5 no escopo de pesquisa/readiness SHADOW do Metis `/build` já acordado. Não representa fill, lucro, executor ou autorização de negociação real. A fase Captura Contínua ainda não terminou.

## Correção da credencial

O usuário identificou na conversa que havia criado/usado uma API de carteira Lightning. Foi orientado a usar a seção My account → WebSocket key, destinada aos dados, sem inserir public/private keys ou depositar SOL. O usuário cadastrou manualmente a URL real de WebSocket no Railway e acionou Deploy, depois informou pronto. O exemplo enviado no chat foi declarado falso e não foi usado como credencial.

Nenhum navegador em nuvem foi usado nesta validação; o usuário o proibiu explicitamente. APIs/credenciais são configuradas manualmente por ele. Apenas conectores de Railway, Supabase e GitHub foram usados para implantação/status/logs, SQL agregado e registro. Nenhuma chave existente foi recuperada ou exposta.

O coletor aceitou a entrada como WEBSOCKET_URL, extraiu a chave internamente e manteve o destino fixo `wss://pumpdev.io/ws`. Autenticação continuou por frame `auth`, com a chave fora de URL de rede e logs. A capacidade só foi elevada após resposta real status ok/tier free. A compatibilidade de formato não substituiu confirmação remota.

## Implantação e código

- Serviço `pulse-shadow-observer`, projeto Railway `5a788a72-3a27-462e-92ec-1779d915c621`, production `2b5b493e-90d5-42a9-974f-f0c7b196b189`.
- Deployment **`1c273031-e29c-4ed2-9cc4-7c345b57458b`**, criado às 20:51:19 UTC e SUCCESS às **20:51:44 UTC / 16:51:44 America/Cuiaba**.
- Fonte fixada: **`725f8c361a58e8f0f22f270b4b5d3f1281e0d694`**, branch exclusiva `deploy/pulse-shadow-observer`.
- Base funcional testada na main: `fc6a14a439c89dee574921acf156eb45786e3a12`; comparação de árvores confirmou somente a ausência de `railway.toml` na branch exclusiva. Manifest da main e Kronos preservados.
- O cadastro da chave foi manual; nenhuma outra configuração/recurso/plano foi ampliado por esta validação.
- Plataforma confirmou Online, **1/1 running**, zero crashes/warnings/criticals e nenhuma alteração pendente.

O código existente já havia passado **47 testes focados**, CI [Pulse Phase 1 38952408715](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38952408715) e [Pulse SHADOW 38952408668](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38952408668), inclusive o job observer-container. Não houve mudança funcional após esses checks para cadastrar a credencial correta. Os cenários offline não foram confundidos com esta prova real.

## Evidência do feed real

Heartbeat de **20:53:32 UTC / 16:53:32 America/Cuiaba**, específico do deployment acima:

| Indicador | Valor |
|---|---|
| Modo | SHADOW_EVENTS_ONLY |
| Socket / upstream / registry | Conectado / conectado / saudável |
| Auth / resposta / tier | AUTHENTICATED / ok / free |
| Formato da entrada / capacidade local | WEBSOCKET_URL / 25 |
| Registry elegível / seleção / confirmadas agora | 6 / 6 / 6 |
| Categoria B | 1 elegível, selecionada e confirmada |
| Categoria C | 5 elegíveis, selecionadas e confirmadas; OBSERVE_ONLY |
| ACKs | 1 ACK de lote com as seis chaves aplicadas |
| ACKs parciais / inesperados / timeout | 0 / 0 / 0 |
| Pendência / erro de subscriptions | Nenhuma / nenhum |
| Estado de cobertura | ALL_REGISTERED_SUBSCRIPTIONS_CONFIRMED |
| Eventos / PASS / SKIP | 21 / 4 / 17, apenas sinais SHADOW |
| Fila / append local / submissões remotas aceitas | 0 / 42 / 42 |
| Erros de escrita / controle / reconnects | 0 / 0 / 0 no intervalo |
| Persistência | LOCAL_AND_SUPABASE |

`confirmed_now=6` e a correspondência exata do ACK provam simultaneidade. Não foi usada a contagem histórica de carteiras visitadas na rotação anônima. As primeiras leituras positivas às 20:52:02 e 20:52:12 também tinham seis confirmadas. O maior intervalo descoberto da inicialização registrado era 615 ms; métricas de tempo são por carteira e não porcentagem de eventos recebidos.

## Evidência no Supabase

SQL somente leitura às **20:52:48 UTC / 16:52:48 America/Cuiaba**, filtrando inserções desde o início do novo processo às 20:51:42 UTC:

- **11 eventos PumpDev** inseridos.
- **11 sinais SHADOW** inseridos.
- **11 pares correspondentes**, cruzados internamente por usuário, assinatura, carteira e mint.
- **0 eventos sem sinal SHADOW correspondente** nesse filtro.
- Primeiro insert às 20:51:46 UTC; último às 20:52:34 UTC.

Nenhum identificador privado foi retornado. O heartbeat posterior já contabilizava 21 eventos; a diferença decorre dos horários distintos durante captura ativa. `cold_remote_written` mede submissões aceitas, não insert count; a prova de linhas foi a consulta SQL independente. Sem `run_id` nas tabelas, a correlação de janela/contadores não é atribuição exclusiva por instância.

## Limites e próxima etapa

Esta conclusão é de **cobertura das subscriptions do registry observado e persistência inicial operacional**. `event_completeness_verified=false`, `missed_events=null`, `provider_trade_quota_verified=false` e `survives_restart=false` continuam explícitos. Não prova completude de todos os eventos do mercado, saldo remanescente da cota, ausência de gaps ou recuperação durável.

Os deployments anteriores com AUTH_REJECTED representam lacunas e não entram como captura válida ou piloto de 24h. A nova captura verificada também não conclui nem inicia automaticamente a aceitação formal desse piloto.

**Próximo bloco: 3/5 — resiliência, recuperação e lease**, mantendo uma única réplica/conexão e SHADOW. Depois: integridade/filas/gaps/P50/P95 e piloto formal de 24h com testes de falha. Nenhuma ordem real, assinatura, promoção de C ou mudança de risco foi realizada.
