# Pulse — recuperação durável e exclusão de coletores

## Resultado oficial — 19/10/2026, 20:44 America/Cuiaba

Captura Contínua está em **3/5 blocos concluídos**: serviço permanente, subscriptions e recuperação/lease. A nova versão foi implantada e o replay do histórico foi confirmado pelo banco, com fila final vazia e seis subscriptions simultâneas. Preço Executável mantém 5/5 no escopo SHADOW de pesquisa/readiness já acordado; não representa fill ou lucro. Categoria C continua OBSERVE_ONLY.

## Incidente encontrado e recuperação do processo antigo

Às 00:29 UTC de 20/10 (20:29 de 19/10 em Cuiabá), o observador ainda tinha seis carteiras simultâneas confirmadas, mas a persistência estava travada: HTTP 409, fila de 17.218 registros, 19.296 registros locais e 3.585 erros acumulados. O banco não tinha novos inserts desse fluxo desde 18/10 às 18:23 UTC. O processo foi preservado enquanto se destravava a fila, pois parte dela existia apenas na memória.

O sink legado enviava `resolution=ignore-duplicates` sem informar `on_conflict`. O conflito padrão era o UUID primário, enquanto a deduplicação pretendida usa `(user_id,provider,signature)` nos eventos e `(user_id,signature)` nos sinais. Uma ponte temporária no banco passou a ignorar somente duplicatas com identidade igual em requests backend com esse header. Identidades divergentes continuam como erro. Nenhuma restrição única, RLS ou política de cliente foi removida.

A primeira verificação da ponte detectou uma referência a um campo exclusivo de eventos no trigger compartilhado. A segunda migração corrigiu a seleção por tabela. A verificação em transação, totalmente revertida, confirmou duplicatas ignoradas e colisões rejeitadas. O processo antigo drenou sua fila sem reinício: às 00:35 UTC, fila zero e mais de 8.600 novos eventos tinham sido recuperados desde a correção. Contadores de submissão aceita não foram tratados como contagem de inserts novos.

## Implementação em operação

- Outbox própria do observer, no volume existente, em `PULSE_EVENT_LOG.outbox`. Dados são serializados, validados, protegidos por checksum e gravados com fsync de arquivo e diretório antes de serem classificados como duráveis.
- Gravação local independente da entrega remota. Requests indisponíveis não impedem que novos lotes sejam persistidos. Memória limitada a 8 MiB; pendências em disco a 128 MiB e 10.000 arquivos; cada lote a 100 registros/2 MiB. Saturação, identidade conflitante ou corrupção param a coleta e não apagam pendências.
- JSONL antigo importado uma vez e preservado sem novos appends. Importação interrompida usa IDs determinísticos; restart retoma arquivos pendentes. ACK transacional é obrigatório antes de remover cada arquivo. Sequência local preserva a ordem sem depender do relógio civil.
- Lease backend por usuário/provider, 45 segundos no relógio do banco, renovação a cada 10 segundos e prazo local monotônico conservador. O feed só abre após aquisição. Perda/expiração interrompe o socket; retomada exige lease válido, autenticação e subscriptions novas.
- RPC transacional valida o dono e a geração com lock da linha do lease, grava eventos e sinais e confirma o lote na mesma transação. Resposta perdida permite repetir o mesmo ID; recibo e chaves únicas evitam reinserção. Dono antigo não pode escrever nem liberar o lease do sucessor.
- Duas tabelas de coordenação com RLS, sem permissões de clientes; RPCs SECURITY INVOKER, EXECUTE apenas para service_role. Advisors retornaram somente INFO intencional de RLS sem políticas nesses objetos backend; nenhuma nova função executável por anon/authenticated.
- Migrações locais reproduzem as versões reais já geradas/aplicadas pelo banco via conector; nenhum timestamp foi inventado. O CLI não estava instalado neste ambiente.

## Verificação disponível

Suíte local focada: 67 testes passaram antes do teste adicional de ordem; o arquivo de recuperação atualizado passou seus 12 cenários. Há sobreposição entre rodadas, portanto não somar esses números. Inclui SIGKILL de processo offline após fsync, replay, ACK perdido, banco indisponível, namespace alterado, checksum, limite de fila, recusa de MOCK e conservação da decisão OBSERVE_ONLY.

`pulse/sql/verify-observer-recovery.sql` verificou no banco exclusão, renovação, fencing após expiração, idempotência, colisão, rollback integral de evento quando sinal falha, rejeição do dono antigo e grants privados. A transação foi revertida integralmente; nenhum fixture, lease ou recibo de teste ficou persistido.

## CI e implantação verificados

- Main funcional: `5f7ac471f542b6f15e0a4ab9cd11015f6025e4fb`.
- [Pulse Phase 1 39349062445](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/39349062445): SUCCESS, **624 testes**, zero falhas; job observer-container também SUCCESS com os cenários Docker offline.
- [Pulse SHADOW 39349062406](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/39349062406): SUCCESS, **533 testes**, zero falhas. Suítes sobrepostas; não somar as contagens.
- Branch exclusiva de implantação: `deploy/pulse-shadow-observer`, SHA `89636ec76887e2a7d348527e108a3dfe2bd6e695`. A comparação com a main funcional verificou somente a remoção de `railway.toml` nessa branch; o manifest da main/Kronos foi preservado.
- Railway: projeto `5a788a72-3a27-462e-92ec-1779d915c621`, production `2b5b493e-90d5-42a9-974f-f0c7b196b189`, serviço `pulse-shadow-observer` / `4a646e0d-3d53-48a3-be13-25931227df36`.
- Deployment `882ca973-5d2f-46ce-87f7-6925719e969c`: criado às 00:42:43 UTC de 20/10; **SUCCESS às 00:43:09 UTC / 20:43:09 de 19/10 em Cuiabá**. Online 1/1, zero crashes/warnings/criticals e nenhuma alteração pendente.
- Build confirmou `pulse/Dockerfile.observer`; launcher confirmou UID/GID 1000; healthcheck passou. Recursos mantidos: uma réplica, 0,25 vCPU, 250 MB de memória, volume existente de 500 MB; nenhum domínio público.
- A revisão da alteração preparada no Railway mostrou somente a troca do SHA desse serviço. Nenhuma variável, chave, plano, volume ou outro serviço foi alterado.

## Prova de recuperação no volume real

O processo antigo encerrou por SIGTERM às 00:43:02 UTC, após a fila ser drenada. O novo processo adquiriu o lease e importou **37.416 registros** do JSONL existente. Esse total abrange também histórico anterior ao processo encerrado; não é a contagem de eventos novos nem apenas a fila resgatada do erro 409.

Heartbeat às **00:43:55 UTC / 20:43:55 Cuiabá** confirmou:

| Indicador | Resultado |
|---|---|
| Socket/upstream/registry | Saudáveis |
| Auth/tier/capacidade | AUTHENTICATED/free/25 |
| Carteiras elegíveis/selecionadas/ACKs atuais | 6/6/6 (1 B e 5 C) |
| Lease | HELD, geração 1, renovações sem perdas/erros |
| Histórico encontrado e retomado | 37.416 registros |
| Lotes com ACK transacional | 375 |
| Registros reconhecidos como existentes | 37.416 |
| Inserts novos durante esse replay | 0 eventos e 0 sinais |
| Pendências duráveis/em memória/bytes pendentes | 0/0/0 |
| Erros/retry de entrega | 0/false |

SQL às **00:44:22 UTC / 20:44:22 Cuiabá** confirmou um lease ativo, **375 recibos / 37.416 registros reconhecidos**, sem reinserção de eventos ou sinais. Aquele intervalo inicial não trouxe eventos novos do feed; não foi apresentado como prova de novos inserts. O replay confirmou dados que já tinham sido enviados pelo processo antigo após destravar sua fila. Não houve negociação real nem abertura de um segundo feed para produzir esse resultado.

## Lista oficial da Captura Contínua

| Bloco | Estado |
|---|---|
| 1 — Serviço permanente | Concluído |
| 2 — Seis subscriptions simultâneas | Concluído |
| 3 — Outbox, replay, dedupe e lease/fencing | Concluído no escopo documentado |
| 4 — Integridade, gaps, filas e P50/P95 | Pendente |
| 5 — Piloto medido de 24h e falhas | Pendente |

Próximo bloco: integridade e métricas. O teste de kill abrupto foi offline; os testes SQL foram revertidos; no runtime real houve substituição normal do processo e replay do volume. Não confundir esses três tipos de evidência.

## Limites preservados

A garantia de replay cobre registros completos já sincronizados no volume. Uma queda antes do fsync pode perder a entrada ainda não durável; arquivo temporário parcial/corrupto exige recuperação e para o processo. Não há replay de eventos nunca recebidos durante uma desconexão do provedor, nem prova de completude. O índice de cobertura ainda é por processo (`survives_restart=false` nesse índice), independente da nova outbox. As chaves de dedupe de eventos/sinais continuam no escopo legado de assinatura, não de múltiplos fills de uma mesma transação.

Backfill limitado, gaps, P50/P95, retenção dos recibos e aceitação formal de um piloto medido de 24h continuam nos blocos 4 e 5. O tempo decorrido do processo anterior não resolve a falha de persistência nem constitui piloto aprovado. Nenhuma ordem, assinatura, chave privada, navegador em nuvem, upgrade de plano ou segunda conexão real foi usado.
