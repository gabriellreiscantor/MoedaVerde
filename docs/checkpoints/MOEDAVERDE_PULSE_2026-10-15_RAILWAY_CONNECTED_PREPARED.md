# Pulse — Railway conectado, serviço preparado, runtime pendente

> Atualização de 16/10: as pendências abaixo são históricas. O usuário cadastrou a credencial diretamente no Railway; o build foi corrigido e o observer atingiu SUCCESS, com feed e primeiras gravações confirmados. Estado atual: [checkpoint de runtime de 16/10](MOEDAVERDE_PULSE_2026-10-16_RAILWAY_OBSERVER_RUNNING.md). Não solicitar novamente a autorização já dada nem o cadastro da chave cuja presença foi confirmada.

## Escopo autorizado

O usuário aceitou avançar com a captura contínua após discutir teste gratuito e estimativa de hospedagem, e informou “conectad”. Continuamos na fase 2/5, bloco do serviço permanente, SHADOW ONLY. Não comprar, vender, assinar ou transmitir transações. A pesquisa de preço anterior não deve ser reaberta nem confundida com esta fase.

## Conta e recursos conferidos

Railway OAuth autenticado, conta nova registrada em 15/10/2026, um workspace pessoal e nenhum projeto prévio. Criados e relidos:

| Recurso | Referência |
|---|---|
| Workspace | `81f7815b-2913-4090-9d50-24ed3b48c61f` |
| Projeto privado MoedaVerde | `5a788a72-3a27-462e-92ec-1779d915c621` |
| Ambiente production | `2b5b493e-90d5-42a9-974f-f0c7b196b189` |
| Serviço pulse-shadow-observer | `4a646e0d-3d53-48a3-be13-25931227df36` |
| Volume pulse-observer-data | `481f9ad2-108d-4921-a6b1-5d7c7ab8be48` |

Uma réplica iad, volume 500 MB em `/app/pulse/data`, limite 0,25 GB e 0,25 vCPU; Dockerfile `pulse/Dockerfile.observer`, comando `node src/observer-launcher.mjs`, healthcheck `/health/live`, timeout 120s, sem suspensão/cron, retry de falha 3, overlap 0s e drenagem 15s. O pedido inicial de 512 MB foi recusado porque o plano atual limita 500 MB; inventário confirmou ausência de volume antes de criar o de 500 MB. Nenhum upgrade ou plano pago foi contratado. Limites de recursos não constituem teto monetário da conta.

Aplicadas somente nove variáveis não sensíveis, com deploys ignorados: PORT, PULSE_CONTINUOUS_SHADOW_ENABLED, PULSE_EVENT_LOG, PULSE_HEALTH_INTERVAL_MS, PULSE_HEALTH_PORT, PULSE_MODE, PULSE_PROVIDER, PULSE_REQUIRE_REMOTE_PERSISTENCE e PULSE_SUPABASE_URL. A listagem OAuth retorna nomes, sem valores. Nenhum JWT, API key, private key ou segredo existente foi recuperado.

Consulta read-only ao projeto Supabase existente confirmou um proprietário de registry, seis carteiras: uma B e cinco C habilitadas. O UUID não é incluído neste documento. Não houve alteração de schema, RLS, categorias ou regras financeiras.

## Bloqueio por revisão automática

Uma tentativa de configuração com `PULSE_USER_ID` do registry e `RAILWAY_RUN_UID=0` foi rejeitada. Motivo declarado: transferência do identificador privado do Supabase para Railway sem autorização explícita desse payload/destino, agravada pelo início como root. Nenhum dos dois campos foi aplicado. Não repetir nem transferir por CLI, arquivo, referência ou outro caminho até autorização clara ou alternativa materialmente mais segura que resolva o motivo.

`PULSE_SUPABASE_BACKEND_KEY` está ausente no serviço novo. O plugin Supabase não fornece uma referência secreta utilizável pelo servidor Railway; não recuperar a chave existente nem pedir que seja enviada pelo chat. A configuração privada precisa ocorrer por mecanismo seguro aceito pelo usuário. Não relaxar persistência obrigatória para fazer um deploy parecer saudável.

## Ajuste de implantação

Railway monta volumes como root. Adicionado um launcher Node restrito ao diretório fixo, sem chown recursivo, que limpa grupos e muda GID/UID para 1000 antes de importar o observer. USER node permanece padrão da imagem. Root sem sinalização explícita/mount esperado é recusado. O smoke Docker foi ampliado para verificar PID1 UID/GID e escrita/encerramento nos dois cenários: usuário padrão e mount inicialmente root. Isso prepara uma configuração concreta para revisão; não contorna a rejeição dos campos de ambiente.

Validação local após mudança: 25 testes do observer/registry/sink aprovados; JS e Python analisados sem erro sintático. HEAD inicial confirmado: `e50dee5dadc770ab07e9d37c01e4cdb0268a3307`. Código publicado por atualização condicional de main no commit [`5ca336ac332885863a89eb01f2d04524761f677b`](https://github.com/gabriellreiscantor/MoedaVerde/commit/5ca336ac332885863a89eb01f2d04524761f677b). O manifesto root do Kronos permanece fora do patch.

## CI concluído e origem preparada

No SHA publicado, [Pulse Phase 1, run 38703222955](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38703222955), aprovou 581/581 testes, zero falhas/cancelamentos, smoke mock existente e build Docker. O job `observer-container` executou os cenários `DEFAULT_NON_ROOT` e `RAILWAY_ROOT_VOLUME`: ambos PASSED, rede NONE, modo MOCK, PID1 UID/GID 1000, escrita local e SIGTERM com exit0. Root sem mount explícito foi recusado. Captura 24h e ordens reais continuam false.

[Pulse SHADOW tests, run 38703222932](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38703222932) aprovou 490/490, zero falhas/cancelamentos. Não somar as suítes como casos independentes; há sobreposição.

A origem repo/branch/SHA foi somente preparada no Railway, patch `dd77f7ef-530e-419f-af40-9af104878937`. `get-staged-changes` confirmou exatamente três mudanças não destrutivas: repo `gabriellreiscantor/MoedaVerde`, branch main e commit fixo `5ca336ac332885863a89eb01f2d04524761f677b`. Nenhum dos campos bloqueados foi incluído no patch. `describe-environment` confirmou `latestDeployment=null`; não houve build Railway, teste de acesso GitHub em runtime ou implantação SUCCESS. A origem preparada não prova acesso da Railway ao repositório privado.

## Próximo passo

Publicação e CI do launcher concluídos; evidências registradas. Antes de iniciar: resolver autorização do UUID e bootstrap, e configurar a credencial backend diretamente no ambiente seguro. Depois aplicar a origem preparada e confirmar acesso da Railway ao repositório privado. Só então observar deployment SUCCESS, mount, liveness, registry/feed, primeira submissão aceita e inserção confirmada no banco; registrar o horário real do início do piloto, preservando limites de cobertura e recuperação dos blocos seguintes. Nenhuma coleta deste novo serviço começou nesta entrega.

## Atualização após autorização específica do usuário

O usuário respondeu **“sim”** em 15/10/2026 às 04:16:10 America/Cuiaba à pergunta que descrevia o envio do identificador interno Supabase para este serviço Railway e o preparo inicial do disco como root seguido de queda de privilégios. Essa autorização resolveu o motivo da rejeição anterior. `PULSE_USER_ID` e `RAILWAY_RUN_UID` foram aplicados com deploys ignorados e sua presença foi confirmada por nova listagem OAuth, sem expor valores. A mesma listagem confirmou que `PULSE_SUPABASE_BACKEND_KEY` continua ausente. Não solicitar a autorização dos dois campos novamente.

O serviço tem agora onze variáveis configuradas, além das variáveis fornecidas pela plataforma. Origem ainda apenas preparada e deployment inexistente. Não iniciar um deploy conhecido como incompleto, não simular saúde com MOCK em produção e não trocar a persistência obrigatória por modo local.

Ao conferir a instrução de configuração privada, a documentação primária atual do Supabase confirmou que as chaves Secret modernas não são JWTs e devem ser enviadas em `apikey`, não Bearer. Adicionado helper compartilhado entre registry e sink: `sb_secret_...` somente em apikey; backend legado preservado; Publishable explicitamente recusada. Nenhuma chave real foi lida, gerada, rotacionada ou copiada; testes usam somente fixtures. Não houve mudança no JWT das funções, RLS, schema, categorias ou modo financeiro.

Validação local desse ajuste: **28 testes aprovados**, zero falhas ou cancelamentos. Inclui três novos contratos de integração de headers nas leituras do registry e nos dois POSTs do sink, com transporte mock e recusa de chave pública antes de qualquer request. Publicado no commit `508c6c85b0b9601368866c639983624487e4f932`, via atualização condicional de main. [Pulse Phase 1, run 38705299859](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38705299859) aprovou **584/584** testes e os dois cenários Docker, ambos com PID1 UID/GID 1000, rede NONE, MOCK e SIGTERM exit0. [Pulse SHADOW tests, run 38705299301](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38705299301) aprovou **493/493**. Zero falhas ou cancelamentos; não somar suítes sobrepostas. Não confundir Docker CI com runtime Railway.

Pendência atual: configurar a credencial backend diretamente nas Variables do serviço Railway, pelo usuário, sem passá-la no chat. A conexão OAuth não disponibiliza essa credencial ao servidor. Depois conferir apenas sua presença, aplicar a origem testada e observar o primeiro deployment/registro reais antes de marcar o piloto iniciado. A autorização já obtida não permite recuperar um segredo antigo nem ampliar o escopo para trades.
