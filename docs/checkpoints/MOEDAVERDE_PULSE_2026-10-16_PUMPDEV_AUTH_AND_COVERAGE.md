# Pulse — chave gratuita PumpDev e validação de autenticação

## Escopo

Continuidade da fase 2/5, Captura Contínua, bloco 2: cobertura simultânea das seis carteiras habilitadas (1 B e 5 C). C permanece OBSERVE_ONLY. SHADOW somente; nenhuma assinatura, ordem ou plano pago.

Preço Executável permanece 5/5 no escopo de pesquisa/readiness já acordado. A conclusão desse escopo não representa execução real, fill ou lucro.

## Credencial e implantação

Em 16/10/2026, às 02:59:44 America/Cuiaba, o usuário respondeu “sim” à criação da chave gratuita de dados WebSocket e ao seu cadastro no serviço Railway do MoedaVerde. O login da PumpDev foi verificado pelo painel da conta. Foi usado Get free WS key; nenhuma chave Lightning ou carteira foi criada.

A nova credencial foi transferida diretamente ao campo de configuração do Railway, sem valor no chat, código, checkpoint, URL do coletor ou logs. A credencial Supabase existente não foi recuperada. A alteração preparada continha somente a adição de `PULSE_PUMPDEV_API_KEY`, patch `dc409caa-578c-4c92-a3a6-3d27c0ced84f`.

Deployment `8623d7e3-ee79-4bad-8763-9b18508812ff`, código `c43a3f68f9123c20d1c60148eb455c4e5ccac01e`, atingiu SUCCESS às 07:45:52 UTC / 03:45:52 America/Cuiaba. Esse sucesso era de liveness/implantação. Os logs desde o primeiro heartbeat mostraram AUTH_REJECTED, capacidade zero, zero ACKs e zero eventos desse processo. Não houve comprovação de captura após cadastrar a chave.

Na auditoria de 17:17 UTC / 13:17 America/Cuiaba, a plataforma tinha uma réplica online, sem crashes ou alterações pendentes. O registry estava saudável, com seis elegíveis, mas o observer mantinha AUTH_NOT_READY e nenhuma carteira selecionada. A janela de cobertura indicava indisponibilidade de feed para as seis carteiras; o erro genérico não identificava status/tier/reason do auth. Isso é uma lacuna de captura, não uptime válido de observação ou piloto de 24h.

## Diagnóstico seguro

Foi adicionado `subscriptions.auth_response`, com allowlists fixas de status/tier/reason e flag de correspondência exata do tier. Campos ausentes ou desconhecidos viram MISSING/UNRECOGNIZED; textos arbitrários, mensagens, chave, URLs e identificadores não são copiados. A mudança não afrouxa o gate: status ok e tier conhecido continuam obrigatórios antes de elevar a capacidade. Teste injeta uma credencial fictícia em todos os campos da resposta e verifica sua ausência no estado publicado.

- Testes locais focados: 42/42, sem falhas.
- Código diagnóstico na main: `a283eb426fb7fbd1be8bfb23a6ae411a0e1d5ddb`.
- CI Pulse Phase 1 run `38938912263`: test e observer-container concluídos com sucesso.
- CI Pulse SHADOW run `38938912295`: sucesso.
- Branch de implantação: `472b33ddfd358c42597bd82430b8feeb546a670b`.
- Comparação com a base testada: somente a remoção de `railway.toml` na branch de implantação. Manifest da main e Kronos preservados.
- Patch Railway `14db73d9-125e-4c59-b203-32925ed0e810`: somente o SHA do observer, sem variáveis, ampliação de recursos ou alterações destrutivas.

Deployment diagnóstico `def6b987-974b-46c3-b977-0f4358898db8` atingiu SUCCESS às 17:31:32 UTC / 13:31:32 America/Cuiaba, uma réplica online e nenhuma alteração pendente. O launcher confirmou UID/GID 1000. Heartbeat de 17:31:41 UTC retornou `auth_response={status:free,tier:anonymous,tier_exact:false,reason:MISSING}`, AUTH_REJECTED, capacidade 0, registry 6, seleção 0, ACKs 0 e eventos 0. Não é divergência de maiúsculas no tier; o provedor não aplicou a credencial como conta autenticada. O diagnóstico não distingue chave incorreta, não reconhecida, expirada ou revogada; nenhuma dessas causas foi afirmada como comprovada.

A sessão do painel PumpDev já não estava autenticada na retomada. A próxima ação necessária é login seguro para conferir a credencial da conta na origem; não regenerar/rotacionar nem solicitar seu valor pelo chat. A chave existente no Railway não foi revelada para comparação.

SQL agregado às 17:29:50 UTC encontrou 93 eventos PumpDev inseridos desde o primeiro deploy com chave e nenhum sinal SHADOW correspondente nesse filtro. Há outras fontes de escrita; esses eventos não foram atribuídos ao observer, cujos contadores estavam em zero. Não há `run_id` nas tabelas que comprove autoria exclusiva desta instância.

## Critério de conclusão

Bloco 2 permanece pendente até observar AUTHENTICATED, capacidade suficiente, registry completo, seis selecionadas e seis inscrições confirmadas simultaneamente por ACK do servidor, socket e upstream saudáveis, sem pendências de controle, além de persistência operacional. Contadores de submissões remotas não substituem SQL de inserções. Eventos no banco de outros coletores não provam captura por esta instância.

Completude de eventos, quota mensal remanescente, recuperação/lease, fila durável, P50/P95 e piloto formal de 24h têm validação própria e permanecem fora da conclusão deste bloco.

Fonte primária relida em 16/10: https://pumpdev.io/data-api — autenticação por frame, status ok/free/error, limites anônimo/gratuito e ACKs de subscriptions.
