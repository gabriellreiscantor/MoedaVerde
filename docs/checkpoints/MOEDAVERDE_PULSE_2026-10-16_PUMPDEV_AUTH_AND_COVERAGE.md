# Pulse — chave gratuita PumpDev e validação de autenticação

> Histórico do diagnóstico. A substituição manual pela chave de dados resolveu a autenticação. Em 16/10, 16:53 America/Cuiaba, o feed confirmou seis carteiras simultâneas e SQL comprovou novas gravações. **Captura Contínua: 2/5 blocos concluídos.** Estado atual: [cobertura confirmada](MOEDAVERDE_PULSE_2026-10-16_WALLET_COVERAGE_CONFIRMED.md).

## Histórico da recusa — 16/10, 15:43 America/Cuiaba

**Captura Contínua: 1/5 blocos concluído; bloco 2 ainda bloqueado pela autenticação.** Após o cadastro manual da credencial, o deploy foi aplicado, o formato de entrada foi validado e a resposta real permaneceu `status=free`, `tier=anonymous`. Nenhuma confirmação simultânea 6/6 ou captura nova foi comprovada. O usuário proibiu navegador em nuvem; não tentar login, recuperar o segredo do Railway ou reabrir formulários de credenciais.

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

A sessão do painel PumpDev já não estava autenticada na retomada. A tentativa de login seguro expirou. O usuário assumiu a configuração manual de APIs/credenciais no próprio navegador e **proibiu o uso de navegador em nuvem**. Essa preferência deve ser respeitada na continuidade. Não iniciar outro login ou solicitar segredos no chat. A chave existente no Railway não foi revelada para comparação.

SQL agregado às 17:29:50 UTC encontrou 93 eventos PumpDev inseridos desde o primeiro deploy com chave e nenhum sinal SHADOW correspondente nesse filtro. Há outras fontes de escrita; esses eventos não foram atribuídos ao observer, cujos contadores estavam em zero. Não há `run_id` nas tabelas que comprove autoria exclusiva desta instância.

## Cadastro manual e formato da credencial

O usuário informou pronto após configurar a chave manualmente. Patch `80a7f438-5ea2-471e-a3fd-63d333be8b05`, preparado às 18:43:45 UTC, continha somente `PULSE_PUMPDEV_API_KEY`. A revisão de escopo não revelou o valor. A alteração foi aplicada na continuidade já autorizada. Deployment `d3bdf55e-fefe-4cac-90aa-9ec15a94fbf3` atingiu SUCCESS às 18:59:45 UTC; heartbeat de 19:02:53 UTC ainda mostrou status free/tier anonymous, capacidade 0 e zero eventos.

A inspeção do código mostrou que o cliente enviava todo o conteúdo da variável como chave. A PumpDev também fornece a URL oficial com a chave em query; copiar essa URL inteira para a variável podia produzir autenticação recusada. Essa era uma hipótese de formato, não uma causa comprovada a partir do valor privado.

Adicionado parser compartilhado para chave pura, chave com aspas externas e URL oficial `wss://pumpdev.io/ws?key=...`. Extrai o parâmetro decodificado; o socket continua fixo em `wss://pumpdev.io/ws` e o segredo segue apenas no frame auth. Outros hosts/protocolos/caminhos, userinfo, fragmentos, parâmetros extras/duplicados, placeholders e quebras de linha são recusados sem eco. O diagnóstico mostra somente RAW_KEY/QUOTED_KEY/WEBSOCKET_URL/ABSENT/INVALID. Nenhum valor de credencial foi recuperado para implementar isso.

- Código: `fc6a14a439c89dee574921acf156eb45786e3a12`.
- 47 testes focados passaram; cinco cenários novos cobrem extração/decodificação, preservação da chave, rejeição de destinos e ausência de vazamento. Fixtures não representam auth real.
- CI Pulse Phase 1 run `38952408715` e Pulse SHADOW run `38952408668`: concluídos com sucesso.
- Branch exclusiva: `725f8c361a58e8f0f22f270b4b5d3f1281e0d694`; comparação com a main testada confirmou somente a ausência do manifest raiz.
- Patch `76bf2864-183a-44cf-a5f2-2440a61e4e43`: somente o SHA do observer, sem alteração de credenciais, serviços, recursos ou plano.

Deployment `a60051bf-3c4b-4620-b5fe-dc30ba5f4139` atingiu SUCCESS às **19:43:20 UTC / 15:43:20 America/Cuiaba**, uma réplica online, zero crashes/warnings/criticals e nenhuma operação pendente. Launcher UID/GID 1000. O runtime informou **credential_input=RAW_KEY**: a hipótese de URL completa como causa da recusa **não se confirmou para a entrada atual**. O parser é uma melhoria de compatibilidade, não uma autenticação validada.

Heartbeat de **19:43:57 UTC**:

| Indicador | Resultado |
|---|---|
| Socket / upstream / registry | Conectado / conectado / saudável |
| Auth | AUTH_REJECTED |
| Resposta segura | status free; tier anonymous; reason ausente |
| Formato de entrada | RAW_KEY; valor não recuperado |
| Capacidade / elegíveis / selecionadas / confirmadas | 0 / 6 / 0 / 0 |
| ACKs / pendência / erros de controle | 0 / nenhuma / 0 |
| Eventos / escrita local / submissões remotas | 0 / 0 / 0 |
| Estado de cobertura | AUTH_NOT_READY |
| Ordens reais | Desabilitadas |

SQL agregado às **19:43:57 UTC**, desde o início de captura do novo deployment às 19:43:17 UTC, confirmou **0 eventos PumpDev, 0 sinais SHADOW e 0 pares correspondentes**. Nenhum identificador privado foi retornado. Persistência configurada e ausência de erros não foram usadas como prova de novas gravações.

O contrato de envio permanece `{method:auth,key:...}` no endpoint fixo, com gate remoto status ok/tier reconhecido; os testes preservam a credencial opaca inclusive após decodificação de URL. O servidor não aplicou a credencial atual como conta autenticada. Não se pode concluir pelos códigos observados se a emissão é inválida, a chave foi copiada incorretamente ou o provedor deixou de reconhecê-la. A próxima informação útil deve vir do usuário, no próprio painel: se há uma WebSocket key ativa ou se a seção ainda oferece Get free WS key. Não solicitar o valor da chave nem repetir login via ferramenta.

## Critério de conclusão

Bloco 2 permanece pendente até observar AUTHENTICATED, capacidade suficiente, registry completo, seis selecionadas e seis inscrições confirmadas simultaneamente por ACK do servidor, socket e upstream saudáveis, sem pendências de controle, além de persistência operacional. Contadores de submissões remotas não substituem SQL de inserções. Eventos no banco de outros coletores não provam captura por esta instância.

Completude de eventos, quota mensal remanescente, recuperação/lease, fila durável, P50/P95 e piloto formal de 24h têm validação própria e permanecem fora da conclusão deste bloco.

Fonte primária relida em 16/10: https://pumpdev.io/data-api — autenticação por frame, status ok/free/error, limites anônimo/gratuito e ACKs de subscriptions.
