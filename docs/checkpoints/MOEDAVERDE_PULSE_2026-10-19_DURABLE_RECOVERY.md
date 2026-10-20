# Pulse — recuperação durável e exclusão de coletores

## Estado antes da implantação — 19/10/2026, America/Cuiaba

Captura Contínua permanece **2/5** até a nova versão ser verificada no Railway. Preço Executável mantém 5/5 no escopo SHADOW de pesquisa/readiness já acordado; não representa fill ou lucro. Categoria C continua OBSERVE_ONLY.

## Incidente encontrado e recuperação do processo antigo

Às 00:29 UTC de 20/10 (20:29 de 19/10 em Cuiabá), o observador ainda tinha seis carteiras simultâneas confirmadas, mas a persistência estava travada: HTTP 409, fila de 17.218 registros, 19.296 registros locais e 3.585 erros acumulados. O banco não tinha novos inserts desse fluxo desde 18/10 às 18:23 UTC. O processo foi preservado enquanto se destravava a fila, pois parte dela existia apenas na memória.

O sink legado enviava `resolution=ignore-duplicates` sem informar `on_conflict`. O conflito padrão era o UUID primário, enquanto a deduplicação pretendida usa `(user_id,provider,signature)` nos eventos e `(user_id,signature)` nos sinais. Uma ponte temporária no banco passou a ignorar somente duplicatas com identidade igual em requests backend com esse header. Identidades divergentes continuam como erro. Nenhuma restrição única, RLS ou política de cliente foi removida.

A primeira verificação da ponte detectou uma referência a um campo exclusivo de eventos no trigger compartilhado. A segunda migração corrigiu a seleção por tabela. A verificação em transação, totalmente revertida, confirmou duplicatas ignoradas e colisões rejeitadas. O processo antigo drenou sua fila sem reinício: às 00:35 UTC, fila zero e mais de 8.600 novos eventos tinham sido recuperados desde a correção. Contadores de submissão aceita não foram tratados como contagem de inserts novos.

## Implementação preparada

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

CI e runtime da nova versão ainda precisam ser registrados nesta página antes de marcar o bloco 3/5 concluído.

## Limites preservados

A garantia de replay cobre registros completos já sincronizados no volume. Uma queda antes do fsync pode perder a entrada ainda não durável; arquivo temporário parcial/corrupto exige recuperação e para o processo. Não há replay de eventos nunca recebidos durante uma desconexão do provedor, nem prova de completude. O índice de cobertura ainda é por processo (`survives_restart=false` nesse índice), independente da nova outbox. As chaves de dedupe de eventos/sinais continuam no escopo legado de assinatura, não de múltiplos fills de uma mesma transação.

Backfill limitado, gaps, P50/P95, retenção dos recibos e aceitação formal de um piloto medido de 24h continuam nos blocos 4 e 5. O tempo decorrido do processo anterior não resolve a falha de persistência nem constitui piloto aprovado. Nenhuma ordem, assinatura, chave privada, navegador em nuvem, upgrade de plano ou segunda conexão real foi usado.
