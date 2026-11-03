# Serviço permanente de captura — Pulse SHADOW

## Estado atual — 19/10/2026, 20:44 America/Cuiaba

**Captura Contínua: 3/5 blocos concluídos.** O erro 409 foi destravado sem reiniciar o processo antigo, e a fila foi drenada. A nova versão usa outbox durável com ACK/replay e lease backend antes de abrir o feed. Deployment `882ca973-5d2f-46ce-87f7-6925719e969c` atingiu SUCCESS às 00:43:09 UTC de 20/10 / 20:43:09 de 19/10 em Cuiabá, online 1/1. Confirmou seis subscriptions simultâneas e retomou **37.416 registros** do JSONL em **375 lotes**, todos reconhecidos como existentes: nenhum insert duplicado, fila final vazia, sem erros de entrega. Integridade/gaps/P50/P95 e piloto formal de 24h continuam pendentes. A gravação de eventos novos ainda não havia sido observada na janela inicial dessa prova.

O JSONL anterior foi preservado e importado uma vez; novas pendências ficam em `PULSE_EVENT_LOG.outbox`, no mesmo volume. Não apagar esse diretório nem fazer downgrade para um writer sem lease enquanto a nova versão estiver ativa. O replay cobre registros completos já fsynced; não cobre eventos nunca recebidos durante uma queda do provedor. Ver [checkpoint de recuperação](../docs/checkpoints/MOEDAVERDE_PULSE_2026-10-19_DURABLE_RECOVERY.md) para garantias, limites, migrações e evidências.

Este pacote prepara **um processo Node independente**, sem depender do navegador. Não é executor de trades e não conclui, sozinho, a etapa Captura Contínua. O serviço usa uma branch de implantação exclusiva para evitar herdar o `railway.toml` do Kronos na raiz do monorepo.

## Histórico — 16/10, 16:53 America/Cuiaba

**Captura Contínua: 2/5 blocos concluídos — serviço permanente e cobertura/subscriptions.** Após identificar que havia usado uma API de carteira, o usuário cadastrou manualmente a URL da chave de dados WebSocket no Railway. Deployment `1c273031-e29c-4ed2-9cc4-7c345b57458b` atingiu SUCCESS às 20:51:44 UTC / 16:51:44 America/Cuiaba, online 1/1, sem alterações pendentes. Runtime AUTHENTICATED, tier free, capacidade 25, registry/seleção/confirmação **6/6/6** (1 B e 5 C), ACK exato do lote, upstream saudável e fila vazia. SQL às 20:52:48 UTC confirmou **11 eventos, 11 sinais SHADOW e 11 pares correspondentes**. Heartbeat posterior tinha 21 eventos, sem erros de controle ou escrita. Próximo bloco: resiliência, recuperação e lease. Completude de eventos e piloto de 24h continuam pendentes. Navegador em nuvem está proibido. Ver [checkpoint de cobertura confirmada](../docs/checkpoints/MOEDAVERDE_PULSE_2026-10-16_WALLET_COVERAGE_CONFIRMED.md).

## Primeira implantação verificada em 16/10/2026

**Primeiro bloco da Captura Contínua concluído: serviço hospedado e captura inicial verificada.** Deployment `496e311a-0017-438f-9930-cb47dc20cf9a` atingiu `SUCCESS` às **05:58:21 UTC / 01:58:21 America/Cuiaba**. A plataforma confirmou uma réplica online, zero réplicas em crash e nenhuma alteração pendente. O build usou `pulse/Dockerfile.observer`; `/health/live` passou. O launcher registrou UID/GID 1000 antes de iniciar o observer.

O primeiro registro no banco foi inserido às **05:58:12 UTC / 01:58:12 America/Cuiaba**. Na verificação SQL de 05:59:11 UTC havia **2 eventos pumpdev e 2 sinais SHADOW correspondentes** inseridos desde o início do deployment. O processo informou feed conectado, registry saudável, cinco carteiras selecionadas de seis disponíveis, fila vazia, quatro registros locais e quatro submissões remotas aceitas, zero erros de persistência, reconnects ou controle no intervalo inicial. O contador de submissões não foi usado como contagem de inserções: o banco foi consultado separadamente.

Commit implantado: `215326a0212e4fc3a9f1e0dfcf39d36c6c33de7c`, derivado da `main` `9976ea7b78c3ffcb5c7740a17c9325deffa47c8c`. A comparação dessas árvores confirmou apenas a remoção de `railway.toml` na branch exclusiva; o manifest na `main` foi relido e permaneceu idêntico. Os dois workflows desse código-base passaram: 584 testes principais, 493 SHADOW e os dois cenários Docker; há sobreposição entre suítes.

**Captura Contínua: 1/5 blocos concluído.** Cobertura/subscriptions, recuperação/lease, integridade/métricas e piloto medido de 24h continuam pendentes. A captura inicial acima não inicia nem conclui automaticamente a aceitação formal do piloto de 24h. Ver [checkpoint operacional de 16/10](../docs/checkpoints/MOEDAVERDE_PULSE_2026-10-16_RAILWAY_OBSERVER_RUNNING.md).

## Configuração de produção

Definir no ambiente seguro do serviço, sem commitar nem enviar valores de credenciais pelo chat:

| Variável | Uso |
|---|---|
| `PULSE_MODE=shadow` | Único modo aceito |
| `PULSE_PROVIDER=pumpdev` | Feed suportado pelo processo observer |
| `PULSE_CONTINUOUS_SHADOW_ENABLED=true` | Habilita explicitamente o coletor SHADOW |
| `PULSE_REQUIRE_REMOTE_PERSISTENCE=true` | Exige configuração completa de persistência remota |
| `PULSE_SUPABASE_URL` | URL HTTPS base do projeto |
| `PULSE_SUPABASE_BACKEND_KEY` | Credencial backend, somente no ambiente seguro do serviço |
| `PULSE_USER_ID` | UUID do proprietário dos dados; usado no filtro de registry e nas escritas |
| `PULSE_PUMPDEV_API_KEY` (opcional) | Chave de dados PumpDev ou URL oficial Solana `wss://pumpdev.io/ws?key=...`, cadastrada pelo usuário diretamente no Railway; habilita capacidade maior somente após auth confirmado |
| `PULSE_EVENT_LOG=./data/pulse-events.jsonl` | Registro local dentro do volume |
| `PORT` ou `PULSE_HEALTH_PORT` | Porta HTTP; `PORT` tem precedência, padrão 8080 |

A verificação `npm run observer:check` lê o ambiente do processo, sem ler arquivo de credenciais, abrir feed, escrever no disco ou consultar banco. Retorna códigos fixos e presença de configuração, nunca valores de segredos. Seu sucesso não autentica credenciais, comprova um volume persistente nem mede uptime. O início real verifica se o log local pode ser aberto para append antes de assinar o feed.

O parser de dados aceita chave pura, aspas externas e a URL oficial Solana com exatamente um parâmetro `key`. A URL de entrada nunca se torna o destino de rede: somente a chave extraída é enviada em auth ao endpoint fixo. Hosts/protocolos/caminhos diferentes, userinfo, fragmentos, parâmetros extras/duplicados e placeholders são recusados com erro fixo, sem eco da entrada. `credential_input` registra apenas a classe do formato, sem chave ou URL. Formato reconhecido não comprova que a PumpDev aceitou a credencial.

**Preferência explícita do usuário: APIs/credenciais são cadastradas manualmente por ele; navegador em nuvem está proibido.** Usar conectores para revisão de alterações, implantação, logs e banco, sem revelar credenciais já configuradas ou solicitar valores pelo chat.

O escape `PULSE_REQUIRE_REMOTE_PERSISTENCE=false` existe para investigação local explícita. Ele não é usado pelo Docker de produção nem pelo Compose; um processo sem remoto permanece sem readiness de captura. Configuração remota parcial é recusada mesmo nesse modo.

## Executor em simulação (DRY_RUN) — etapa 1 do executor próprio

Desligado por padrão. Com `PULSE_EXECUTOR_MODE=dry_run`, cada PASS do observer é avaliado fora do caminho quente: checagem da mint via RPC (freeze/mint authority, extensões Token-2022 perigosas), cotação de compra **e** de venda na Jupiter Swap V2 **sem taker** (nenhuma transação é montada), filtros de impacto e de perda no ida-e-volta, e acompanhamento da posição hipotética com novas cotações de venda usando os limites do Exit V2 (hard stop −8%, take profit +12%, trailing 6/3, time stop 20s, saída se o líder vendeu e estamos no lucro). Não existe modo LIVE: o código do executor não assina, não guarda chave e não envia nada (há teste estrutural garantindo isso).

| Variável | Padrão | Uso |
|---|---|---|
| `PULSE_EXECUTOR_MODE` | `off` | `off` ou `dry_run`; qualquer outro valor bloqueia a inicialização |
| `PULSE_JUPITER_API_KEY` | — | Obrigatória em `dry_run`; cadastrada pelo usuário no Railway |
| `PULSE_SOLANA_RPC_URL` | RPC público mainnet | Somente leitura (`getAccountInfo`); HTTPS obrigatório |
| `PULSE_EXECUTOR_STAKE_SOL` | `0.01` | Tamanho hipotético por entrada (0,001–0,1) |
| `PULSE_EXECUTOR_MAX_PRICE_IMPACT_PCT` | `3` | Impacto máximo da compra |
| `PULSE_EXECUTOR_MAX_ROUNDTRIP_LOSS_PCT` | `5` | Perda máxima comprando e vendendo na hora, com taxas de rede |
| `PULSE_EXECUTOR_MAX_OPEN` | `3` | Posições simuladas abertas ao mesmo tempo |
| `PULSE_EXECUTOR_MAX_EVENT_AGE_MS` | `3000` | Idade máxima do BUY do líder |
| `PULSE_EXECUTOR_QUOTE_INTERVAL_MS` | `2000` | Intervalo de recotação das posições |
| `PULSE_JUPITER_MIN_INTERVAL_MS` | `1100` | Espaço mínimo entre chamadas à Jupiter |
| `PULSE_EXECUTOR_PRIORITY_FEE_LAMPORTS` | `100000` | Priority fee estimada por transação no custo |
| `PULSE_EXECUTOR_MIN_MARKET_CAP_SOL` | `0` (desligado) | Market cap mínimo do evento |
| `PULSE_DRY_RUN_LOG` | ao lado de `PULSE_EVENT_LOG` | Diário JSONL de decisões e posições fechadas |

Resultado no heartbeat (`dry_run`): avaliados, WOULD_BUY, motivos de SKIP, abertas, fechadas, ganhos/perdas/desconhecidos e P/L modelado em SOL. Rota de venda perdida fecha como `UNKNOWN`, nunca com o último preço bom. O diário guarda as features de cada decisão para aprendizado futuro. Nada disso é fill nem lucro realizado.

## Implantação concreta

- Repositório: `gabriellreiscantor/MoedaVerde`, branch de implantação `deploy/pulse-shadow-observer`, commit fixo verificado a cada implantação.
- Serviço independente: `pulse-shadow-observer`, **uma réplica** nesta etapa.
- Contexto de build: raiz do repositório.
- Dockerfile: `pulse/Dockerfile.observer`.
- Configurações de build/start/health: no serviço Railway, sem Railway Config File legado. A branch de implantação exclui somente o `railway.toml` da raiz; esse arquivo permanece intacto na `main`. Não criar `railway.json`/`railway.toml` específicos: a API atual recusa essa opção por descontinuação.
- Comando padrão da imagem: `node src/observer-launcher.mjs`, diretório `/app/pulse`. O launcher carrega o observer somente depois de confirmar UID/GID 1000.
- Volume persistente: `/app/pulse/data`, com permissão de escrita para o usuário `node` (UID 1000). Verificar a montagem e as permissões na hospedagem; o diretório criado na imagem não prova permissões de um volume montado.
- Healthcheck de implantação/liveness: `/health/live`.
- Readiness diagnóstico: `/health/ready`.
- Keep-alive/always-on: habilitado na hospedagem; não usar suspensão por inatividade.
- Encerramento: SIGTERM com período de drenagem de pelo menos 15 segundos.

### Volume Railway e identidade do processo

A documentação Railway informa que volumes são montados como root. Nesta imagem, o usuário padrão continua `node`; o processo de captura deve executar como UID/GID 1000. Para Railway, o bootstrap proposto usa `RAILWAY_RUN_UID=0` somente para verificar que `/app/pulse/data` é um diretório real, ajustar o proprietário desse diretório, remover grupos suplementares e mudar GID/UID para 1000, no mesmo PID, antes de importar o observer ou ler suas credenciais. Não faz chown recursivo, não lê arquivos do volume, não inicia feed como root e recusa root sem a combinação explícita de plataforma e mount esperado. SIGTERM continua chegando ao mesmo processo Node.

O smoke Docker testa tanto o usuário padrão quanto um mount temporário inicialmente root. Em ambos exige que PID1 tenha UID/GID 1000, que o volume seja gravável pelo coletor, readiness continue negativo em MOCK e SIGTERM finalize com exit 0. Esses testes simulam as permissões da plataforma; só o runtime hospedado poderá confirmar a montagem real.

No Docker Compose, o volume nomeado, o usuário não root, restart, filesystem somente leitura, tmpfs e limites já estão descritos em `pulse/docker-compose.observer.yml`. Esse arquivo requer um host Docker permanentemente disponível. Não executar o coletor permanente no workspace temporário e chamá-lo de hospedagem 24h.

O Docker usa `npm ci` e o lockfile. O teste do CI constrói a imagem real e a executa como mock com **rede desabilitada**, diretório de dados temporário, sem credenciais e sem banco. Testa liveness, readiness negativo, gravação de fixtures identificadas como `MOCK` e SIGTERM com saída 0. Isso é uma prova de empacotamento e lifecycle, não prova de feed real ou volume durável.

## Saúde e limites do pacote

`/health/live` informa que o processo HTTP responde. Não depende de um trade novo nem de uma chamada de banco por probe. `/health/ready` exige registry saudável, socket e upstream conectados, ACKs das carteiras selecionadas, remoto configurado, ao menos uma submissão aceita pelo remoto e ausência de backoff de escrita. Sem primeiro evento escrito, retorna `AWAITING_FIRST_REMOTE_ACCEPTED_WRITE`; sem ACK, `SUBSCRIPTION_ACKS_NOT_VERIFIED`. Mock sempre retorna não pronto. Nenhuma rota revela carteira, UUID, segredo, payload de evento, saldos ou logs privados.

Readiness comprova os pré-requisitos e ACKs da seleção atual; não comprova cobertura simultânea de todo o registry, completude dos eventos, latência alvo, inserção de novas linhas em todos os POSTs, recuperabilidade da fila após reinício ou uptime de 24h. Na versão anterior, o sink usava ignore-duplicates; o contador histórico `remoteWritten` mede submissões aceitas, não uma contagem confirmada de inserções novas. Os POSTs têm timeout de cinco segundos cada e preservam retry com backoff. Essa limitação do sink anterior foi resolvida para o observer pelo bloco de recuperação de 19/10 descrito no topo; o CLI legado continua com seu sink próprio.

O observer usa o registry B/C já existente e não promove C. A capacidade anônima permanece cinco. Lease/fencing e outbox durável com ACK/replay foram concluídos em 19/10. Backfill limitado, métricas de integridade/latência, retenção de recibos e piloto formal de 24h continuam pendentes nos blocos seguintes.

## Cobertura de carteiras e confirmações do feed

Validação anterior ao cadastro da chave: deployment `64584522-949a-4db7-987e-803f3c2176af` atingiu `SUCCESS` às 06:23:43 UTC / 02:23:43 America/Cuiaba. O runtime confirmou cinco inscrições simultâneas e seis carteiras distintas ao longo da primeira troca, com três ACKs (inscrição inicial, remoção, substituição), sem erros. Naquele momento a chave estava ausente e o estado era `PARTIAL_CAPACITY`. CI da base passou 606 testes principais, 515 SHADOW e os dois cenários Docker. Ver [checkpoint histórico de cobertura](../docs/checkpoints/MOEDAVERDE_PULSE_2026-10-16_WALLET_COVERAGE_PARTIAL.md). As recusas de auth posteriores foram diagnosticadas e resolvidas quando o usuário substituiu a credencial pela chave de dados correta. A validação simultânea 6/6 e a conclusão do bloco 2 estão documentadas no topo deste guia.

Contrato primário consultado em 16/10: [PumpDev Data API](https://pumpdev.io/data-api). Sem chave, o provedor permite cinco subscriptions compartilhadas entre tokens e carteiras. A conta gratuita com chave permite 25; o coletor mantém um teto local de 25 mesmo em planos superiores. O limite de uma conexão por IP é preservado: não criar sockets adicionais para contornar capacidade. As cotas mensais do feed são separadas da capacidade simultânea; o cliente não afirma conhecer a quota remanescente.

Sem `PULSE_PUMPDEV_API_KEY`, a seleção continua com B prioritária e C em rotação a cada janela de 120 segundos, aplicada na atualização do registry a cada 60 segundos. Com 1 B e 5 C, uma C fica fora a cada seleção. Visitar seis ao longo de um ciclo não significa cobrir seis ao mesmo tempo.

Com a chave cadastrada diretamente nas Variables do serviço, o coletor envia um frame `auth`, mantendo a chave fora da URL, e aguarda `status=ok` e tier reconhecido. Só depois libera até 25 slots e refaz a seleção a partir do cache. Chave rejeitada, tier desconhecido ou autenticação sem confirmação mantém capacidade zero e readiness negativo; não há fallback silencioso para anônimo. Cada reconexão exige autenticação e ACKs novos. O diagnóstico `auth_response` contém apenas labels de allowlists fixas, flags e MISSING/UNRECOGNIZED; nunca copia textos arbitrários do provedor ou valores de chave. Credenciais existentes do Railway/Supabase não são recuperadas por ferramentas.

Pedidos de subscribe/unsubscribe são serializados, comparando método e chaves retornadas pelo servidor. A carteira só entra no conjunto confirmado após ACK; uma substituição espera o ACK de remoção antes de usar o slot. ACK parcial registra somente o conjunto aplicado e bloqueia repetição automática. Timeout de oito segundos encerra a sessão cujo estado ficou incerto e reconecta com o backoff existente, sem reaproveitar slots como confirmados. Mensagens de uma conexão antiga não mudam a cobertura atual.

Cada heartbeat inclui `subscriptions` e `coverage`, somente com agregados, sem endereços ou aliases. A medição usa tempo monotônico por carteira, com denominador explícito: wallet-ms elegíveis, confirmados, fora da seleção, sem ACK e com feed indisponível. Exibe contagem atual e contagem já confirmada ao menos uma vez, por B/C, maior intervalo descoberto e percentual do tempo de inscrição confirmado. As métricas são desta instância e do registry observado, reiniciam com o processo e não são P50/P95 de latência nem percentuais de eventos recebidos. Se a leitura atingir o limite de 200 linhas, a completude do registry permanece não verificada.

`ALL_REGISTERED_SUBSCRIPTIONS_CONFIRMED` exige todo o registry observado no conjunto atual confirmado, capacidade suficiente, socket/upstream ativos e registry completo. Com seis habilitadas e acesso anônimo, o estado permanece `PARTIAL_CAPACITY`, mesmo quando a rotação já confirmou as seis em momentos distintos. `missed_events=null`, `event_completeness_verified=false` e `provider_trade_quota_verified=false` preservam as lacunas. A cobertura simultânea 6/6 foi validada no runtime de 16/10 após autenticação gratuita e um ACK real de lote com as seis chaves aplicadas. Isso não comprova completude de eventos, recuperação ou uptime de 24h.

## Acesso à hospedagem

Em 15/10 o usuário conectou Railway. Foram criados o projeto privado [MoedaVerde](https://railway.com/project/5a788a72-3a27-462e-92ec-1779d915c621), ambiente production, serviço independente `pulse-shadow-observer` e volume de 500 MB em `/app/pulse/data`. Configuração preparada: uma réplica em iad, limite de 0,25 GB de memória e 0,25 vCPU, healthcheck `/health/live`, sem suspensão ou cron, drenagem de 15 segundos. Nove variáveis não sensíveis foram aplicadas. Não houve alteração do Kronos, criação de assinatura paga ou consulta ao valor de segredos.

A revisão automática inicialmente rejeitou aplicar `PULSE_USER_ID` obtido do Supabase junto de `RAILWAY_RUN_UID=0`: apontou ausência de autorização explícita para enviar o identificador privado a esse destino e o aumento de sensibilidade por root. Após o usuário responder **“sim”** à aprovação específica em 15/10, ambos foram aplicados com `skipDeploys=true` e sua presença foi relida, sem mostrar valores. O bootstrap continua restrito ao preparo do diretório e remove privilégios antes de carregar o coletor; passou nos dois cenários Docker no CI do commit `5ca336ac332885863a89eb01f2d04524761f677b`.

O usuário cadastrou `PULSE_SUPABASE_BACKEND_KEY` diretamente nas Variables do serviço Railway. A presença do nome foi confirmada novamente em 16/10; o valor não foi consultado. Presença não autentica a chave. Para eventual troca, usar uma chave de servidor do projeto Supabase, diretamente no ambiente seguro; não usar Publishable/anon nem token de sessão. Não enviar o valor pelo chat, recuperar segredos existentes por ferramentas ou relaxar a persistência obrigatória.

Compatibilidade das chaves: o coletor envia chaves modernas `sb_secret_...` somente no header `apikey`, porque não são JWTs. O caminho legado mantém `apikey` e Bearer para compatibilidade com chaves backend JWT já existentes. Publishable é recusada antes de qualquer chamada de registry ou sink. Essas regras valem para leitura do registry e gravações de eventos/sinais; nenhuma configuração de JWT das Edge Functions foi alterada. Referência primária: [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).

A primeira tentativa de implantação, `b04090fc-ef3c-4789-84d0-2e88453d06f1`, falhou no build em 15/10. O log mostrou `services/kronos/Dockerfile` e `COPY server.py`, apesar do Dockerfile correto estar configurado no serviço: o `railway.toml` da raiz prevaleceu. Não houve runtime, captura ou início do piloto nessa tentativa. O código do observer no commit `508c6c85b0b9601368866c639983624487e4f932` já havia passado 584 testes principais, 493 SHADOW e os dois cenários Docker; as suítes têm sobreposição.

Em 16/10 a tentativa de selecionar uma configuração específica foi recusada pela API Railway com `INVALID_ARGUMENT`, informando que Config as Code foi descontinuado. Nenhuma configuração foi aplicada nessa tentativa. O arquivo específico foi removido e a solução passou a ser uma branch de implantação exclusiva, derivada da `main` e excluindo apenas o `railway.toml` da raiz. O contexto de build continua na raiz para incluir o módulo compartilhado em `supabase/functions`. A `main` e a configuração do Kronos nela permanecem preservadas.

Para atualizar o observer, preparar um commit da branch de implantação com o código aprovado da `main`, sem o manifest legado da raiz, e comparar as árvores: a única diferença esperada no código-fonte de implantação é a ausência desse arquivo. Fixar esse SHA somente no serviço `pulse-shadow-observer`, revisar as alterações preparadas antes de aplicar e verificar `pulse/Dockerfile.observer` no novo build. Uma atualização da `main` não atualiza automaticamente o coletor fixado. Não fundir a remoção do manifest de volta na `main`. Só registrar captura iniciada após feed e persistência comprovados.

Documentação primária consultada em 16/10/2026: [monorepos](https://docs.railway.com/deployments/monorepo), [precedência da configuração em código](https://docs.railway.com/config-as-code/reference), [healthchecks](https://docs.railway.com/deployments/healthchecks), [volumes](https://docs.railway.com/volumes/reference) e [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code). A orientação geral sobre novos serviços não impediu a leitura observada do manifest legado nesta implantação; o log real determinou a correção. A implantação exclusiva não depende de manifest legado nem altera a infraestrutura do Kronos.
