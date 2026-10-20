# Pulse — cobertura medida, ACKs reais e seis carteiras em rotação

> Registro histórico da rotação anônima. A substituição manual pela chave de dados posteriormente validou auth e seis carteiras simultâneas. **Captura Contínua agora em 2/5 blocos concluídos.** Estado atual: [cobertura confirmada](MOEDAVERDE_PULSE_2026-10-16_WALLET_COVERAGE_CONFIRMED.md); histórico do diagnóstico em [autenticação](MOEDAVERDE_PULSE_2026-10-16_PUMPDEV_AUTH_AND_COVERAGE.md).

## Resultado e contagem

**Fase 2/5, Captura Contínua: primeiro bloco concluído; segundo bloco parcialmente validado.** O coletor online passou a medir cobertura e confirmou, no feed real, seis carteiras diferentes ao longo de uma troca de seleção, mantendo cinco simultâneas. Não chamar essa rotação de cobertura simultânea 6/6. A próxima dependência concreta é cadastrar a API key de dados da conta gratuita PumpDev diretamente no Railway e confirmar seis ACKs simultâneos no runtime.

| Bloco da Captura Contínua | Estado |
|---|---|
| 1 — Serviço permanente | Concluído; online no Railway |
| 2 — Cobertura/subscriptions | Parcial: ACKs e rotação verificados; 6/6 simultâneas aguardam chave |
| 3 — Resiliência, recuperação e lease | Pendente |
| 4 — Integridade, filas, gaps e P50/P95 | Pendente |
| 5 — Piloto medido de 24h e falhas | Pendente |

Preço Executável permanece 5/5 no escopo de pesquisa de custos/readiness SHADOW acordado; isso não comprova fills, lucro nem execução real. Nenhuma ordem foi assinada ou enviada por este trabalho.

## Problema e implementação

A auditoria mostrou que o listener anterior incluía uma carteira em `subscribed` imediatamente após `ws.send`, sem examinar o ACK do servidor. Também não media o tempo em que cada carteira ficava fora da seleção. O registry real tinha **1 B e 5 C**, com cinco slots anônimos.

O listener agora mantém separadamente seleção desejada, operação pendente e conjunto confirmado. Correlaciona ACKs por sessão, método e chaves efetivamente aplicadas. Remove e aguarda confirmação antes de adicionar substituições. ACK parcial bloqueia repetição automática; ACK inválido não confirma chaves. Timeout de oito segundos fecha a sessão incerta antes de reconectar; frames antigos não recuperam estado. Readiness exige ACKs da seleção atual e upstream saudável. C permanece OBSERVE_ONLY.

Adicionada autenticação opcional por `PULSE_PUMPDEV_API_KEY`, somente em frame `auth`, sem segredo na URL. Com chave configurada, a capacidade fica em zero até `status=ok` e tier reconhecido; só então permite até 25, inclusive em planos cujo limite seria maior. Falha não regride silenciosamente para anônimo. Reconexões exigem autenticação e ACKs novos. Sem chave, permanece uma única conexão e cinco slots, com B prioritária e rotação de C em janelas de 120 segundos, aplicada nos refreshes de 60 segundos.

O módulo `ObserverCoverage` mede tempo monotônico por carteira e emite apenas agregados: wallet-ms elegíveis, confirmados, fora da seleção, sem ACK e com feed indisponível; maior intervalo descoberto; contagens por B/C; carteiras confirmadas ao menos uma vez. Leitura de registry no limite de 200 linhas não prova registry completo. O estado é desta instância, reinicia com o processo e não estima eventos perdidos. Não houve alterações em Supabase schema/RLS, Edge Functions, interface, classificação das carteiras ou executor.

## Commits e publicação

- Base anterior da `main`: `74077c1b2d4efaf42db721de3e3a76c93404b5a7`.
- Código e testes publicados na `main`: **`64d164a2f13e56f027de69118e428e37591027f3`**.
- Commit implantado: **`c43a3f68f9123c20d1c60148eb455c4e5ccac01e`**, branch `deploy/pulse-shadow-observer`.
- Branch atualizada sem force, com os históricos da branch anterior e da nova base como pais. Comparação contra a base testada confirmou apenas `railway.toml` removido nessa branch; o manifest e o código Kronos na `main` permanecem preservados.
- Patch Railway `3cac4f05-fa9f-4cf1-8ebc-c0d0120e3ea4`: apenas o SHA do observer, sem alterações destrutivas, variáveis ou outros recursos. Aplicação dentro da continuidade autorizada pelo usuário.

## Testes

**238 testes disponíveis no snapshot local** passaram; esse snapshot não contém a suíte completa do repositório. Foram adicionados **22 cenários** de ACK, timeout, troca pendente, rejeição, reconexão, auth, limites, tempo de cobertura, leitura truncada e ausência de vazamento de identidades/chaves.

- [Pulse Phase 1 — run 38860449319](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38860449319): **606/606**, zero falhas/cancelamentos.
- No mesmo run, DEFAULT_NON_ROOT e RAILWAY_ROOT_VOLUME passaram em Docker real, rede NONE, MOCK, UID/GID 1000 e SIGTERM exit 0.
- [Pulse SHADOW tests — run 38860449339](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38860449339): **515/515**, zero falhas/cancelamentos.

As suítes têm sobreposição; não somar seus totais. Autenticação gratuita e seis simultâneas passaram em fixtures, mas isso não foi rotulado como autenticação real.

## Runtime Railway e banco

Serviço `pulse-shadow-observer`, ID `4a646e0d-3d53-48a3-be13-25931227df36`, no [projeto MoedaVerde](https://railway.com/project/5a788a72-3a27-462e-92ec-1779d915c621), production `2b5b493e-90d5-42a9-974f-f0c7b196b189`.

Deployment **`64584522-949a-4db7-987e-803f3c2176af`** criado às 06:23:16 UTC e `SUCCESS` às **06:23:43 UTC / 02:23:43 America/Cuiaba**. Build usou `pulse/Dockerfile.observer`; `/health/live` aprovado. Launcher registrou UID/GID 1000 antes do observer; volume de 500 MB montado no mesmo caminho. A plataforma confirmou **Online, 1/1 running, zero crashes/warnings/criticals e nenhuma operação pendente**. Recursos e quantidade de serviços não foram ampliados; não houve contratação de plano pago.

Heartbeat às **06:24:51 UTC / 02:24:51 America/Cuiaba**:

| Indicador | Valor |
|---|---|
| Acesso / capacidade | ANONYMOUS / 5 |
| Registry / socket / upstream | Saudável / conectado / conectado |
| Elegíveis / selecionadas / confirmadas agora | 6 / 5 / 5 |
| Carteiras confirmadas ao menos uma vez | 6 — 1 B e 5 C |
| ACKs / seleções diferentes | 3 / 2 |
| ACKs parciais, inesperados, timeout | 0 / 0 / 0 |
| Erros de controle / reconnects / persistência | 0 / 0 / 0 no intervalo |
| Fila / append local / submissões remotas aceitas | 0 / 6 / 6 |
| Eventos / PASS / SKIP | 3 / 1 / 2, somente sinais SHADOW |
| Janela de medição do processo | 70.811 ms |
| Tempo confirmado agregado | 82,66% dos wallet-ms elegíveis, não percentual de eventos |
| Maior intervalo descoberto observado | 60.467 ms |
| Estado | PARTIAL_CAPACITY |
| Todo o registry simultaneamente confirmado | false |
| Completude dos eventos / quota remanescente | Não verificadas |

A sequência de três ACKs comprova inscrição inicial, remoção e substituição reais; o máximo confirmado permaneceu cinco. O contador `acknowledged_once=6` não foi usado para afirmar seis simultâneas.

SQL somente leitura às **06:25:00 UTC**, filtrando inserções desde 06:23:40 UTC, confirmou **5 eventos pumpdev, 5 sinais SHADOW e 5 pares correspondentes** por usuário, assinatura, carteira e mint. Esse SQL ocorreu depois do heartbeat de três eventos, durante captura ativa. Nenhum identificador privado foi retornado. A correlação temporal e os contadores são complementares; as tabelas ainda não distinguem instâncias exclusivas de captura. Submissões aceitas não foram confundidas com inserções novas.

## Dependência para concluir o bloco 2

A listagem de nomes de variáveis confirmou ausência de `PULSE_PUMPDEV_API_KEY`; nenhum valor de segredo foi lido. O usuário recebeu instrução concreta para criar a conta gratuita em [PumpDev](https://pumpdev.io/my-account) e cadastrar a chave diretamente em **Variables** do serviço Railway. Não enviar a chave pelo chat. A credencial Supabase já cadastrada não precisa ser solicitada novamente.

Fonte primária consultada em 16/10: [PumpDev Data API](https://pumpdev.io/data-api), que documenta cinco slots anônimos e 25 na conta gratuita com chave, além de ACKs com as chaves efetivamente aplicadas e autenticação por frame. Não criar outra conexão/IP para contornar limites. As cotas mensais de trades são uma restrição separada; não afirmar disponibilidade ilimitada.

Quando o usuário avisar que cadastrou a chave: conferir somente presença do nome e estado das alterações/deployment; aplicar alterações de ambiente já autorizadas se necessário; observar `SUCCESS`, `AUTHENTICATED`, capacidade 25, registry 6, seleção 6 e **seis inscrições confirmadas simultaneamente**, sem pendências/erros, com persistência saudável. Só então marcar bloco 2 concluído. Não mudar para LIVE, ampliar recursos pagos ou afirmar piloto de 24h concluído.
