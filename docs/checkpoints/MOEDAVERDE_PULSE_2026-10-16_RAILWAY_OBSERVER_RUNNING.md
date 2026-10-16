# Pulse — observer Railway online e captura inicial verificada

> Snapshot da primeira implantação. A atualização posterior validou autenticação gratuita, seis carteiras simultâneas por ACK e novas gravações no banco. **Blocos 1 e 2 concluídos; Captura Contínua em 2/5.** Estado atual e novo SHA/deployment: [cobertura confirmada de 16/10](MOEDAVERDE_PULSE_2026-10-16_WALLET_COVERAGE_CONFIRMED.md).

## Resultado e escopo

Em **16/10/2026**, o serviço independente `pulse-shadow-observer` foi implantado e começou a coletar eventos e sinais em **SHADOW_EVENTS_ONLY**. O deployment atingiu `SUCCESS`; feed, registry e primeiras gravações foram verificados. **Primeiro bloco da Captura Contínua concluído.** Não representa conclusão da fase inteira, comprovação de lucro ou autorização de execução financeira.

| Etapa geral | Estado |
|---|---|
| Preço Executável | 5/5 no escopo de pesquisa SHADOW do Metis `/build` auditado |
| Captura Contínua | 1/5 blocos; serviço hospedado e captura inicial comprovados |
| Lucro líquido validado | Pendente |
| Executor MoedaVerde | Pendente |
| Risco e Capital | Pendente |

Os outros quatro blocos de Captura Contínua são: cobertura/subscriptions; resiliência, recuperação e lease; integridade, filas, gaps e P50/P95; piloto medido de 24h e falhas. A categoria C permanece de observação; a captura SHADOW não promove carteiras nem envia ordens.

## Causa do build anterior e correção aplicada

O deployment `b04090fc-ef3c-4789-84d0-2e88453d06f1`, de 15/10, falhou antes do runtime. Seu build carregou `services/kronos/Dockerfile` e tentou `COPY server.py`, porque o `railway.toml` da raiz prevaleceu sobre o Dockerfile correto configurado no serviço.

A tentativa de selecionar `/pulse/railway.observer.json` foi recusada pela API Railway com `INVALID_ARGUMENT`: Config as Code descontinuado. Nenhuma configuração dessa tentativa foi aplicada; o arquivo específico foi removido da `main`. Não foi uma rejeição de permissão nem uma pendência a devolver ao usuário.

A solução implantada usa a branch exclusiva **`deploy/pulse-shadow-observer`**, derivada da `main`, removendo somente o manifest legado da raiz nessa branch. A comparação GitHub entre a base `9976ea7b78c3ffcb5c7740a17c9325deffa47c8c` e o commit de implantação `215326a0212e4fc3a9f1e0dfcf39d36c6c33de7c` confirmou exatamente um arquivo removido: `railway.toml`. O conteúdo do manifest na `main` foi relido e comparado com o original, sem diferenças. Nenhum código do Kronos foi alterado.

O patch Railway revisado `d3c2d522-1746-4357-9150-6efb19c4bb38` tinha apenas duas mudanças não destrutivas no observer: branch e SHA. Foi aplicado dentro da implantação já autorizada pelo usuário. Não houve nova assinatura paga, criação de serviço adicional ou leitura de credencial.

## Infraestrutura e implantação

- [Projeto MoedaVerde](https://railway.com/project/5a788a72-3a27-462e-92ec-1779d915c621), ambiente production `2b5b493e-90d5-42a9-974f-f0c7b196b189`.
- Serviço `pulse-shadow-observer`, ID `4a646e0d-3d53-48a3-be13-25931227df36`.
- Deployment **`496e311a-0017-438f-9930-cb47dc20cf9a`**; criado 05:57:45 UTC; `SUCCESS` às **05:58:21 UTC / 01:58:21 America/Cuiaba**.
- Commit fixo **`215326a0212e4fc3a9f1e0dfcf39d36c6c33de7c`**, branch `deploy/pulse-shadow-observer`.
- Contexto de build `/`; Dockerfile `pulse/Dockerfile.observer`; comando `node src/observer-launcher.mjs`; healthcheck `/health/live` aprovado.
- Uma réplica em `iad`, limite de 0,25 GB de memória e 0,25 vCPU. Esses são limites, não medições de consumo ou custo mensal.
- Volume de 500 MB em `/app/pulse/data`; montagem registrada pela plataforma e append local confirmado pelos contadores. A durabilidade após falha/restart ainda pertence ao bloco de recuperação.
- Launcher registrou `NON_ROOT_READY`, UID/GID **1000/1000**, antes de iniciar o observer. O bootstrap root já aprovado continua restrito ao diretório de montagem.
- Read-back final da plataforma: **Online, 1/1 running, 0 crashed, zero warnings/criticals, nenhuma operação pendente**. Nenhum domínio público foi criado.

`PULSE_SUPABASE_BACKEND_KEY` foi cadastrado pelo usuário diretamente no Railway e sua presença foi confirmada por nome. O valor não foi consultado, copiado ou exibido. As autorizações específicas de `PULSE_USER_ID` e `RAILWAY_RUN_UID=0` dadas em 15/10 continuam válidas; não há pendência de confirmação desses itens.

## Evidências de captura e persistência

O processo iniciou às 05:58:11 UTC. O primeiro evento foi inserido no banco às **05:58:12.685 UTC / 01:58:12 America/Cuiaba**. Esse horário marca a captura inicial observada, não um piloto formal de 24h aprovado.

Heartbeat do processo às 05:59:01 UTC:

| Indicador | Valor observado |
|---|---|
| Modo / feed | SHADOW_EVENTS_ONLY / pumpdev |
| Feed / registry | Conectado / saudável, origem Supabase |
| Carteiras disponíveis / selecionadas | 6 / 5 |
| Eventos / decisões | 2 / 2 SKIP, 0 PASS |
| Mensagens brutas | 5 |
| Fila / registros locais | 0 / 4 |
| Submissões remotas aceitas | 4; não equivalem por definição a inserções novas |
| Erros de persistência / controle / reconnects | 0 / 0 / 0 no intervalo inicial |
| Ordens reais | Desabilitadas |

Consulta SQL somente leitura às **05:59:11 UTC**, filtrando inserções posteriores a 05:57:45 UTC: **2 eventos pumpdev**, **2 sinais com `config_snapshot.mode=shadow`** e **2 eventos com sinal correspondente** por usuário, assinatura, carteira e mint. Nenhum desses identificadores foi retornado na auditoria. Registry agregado: **1 B e 5 C** habilitadas.

Os contadores do processo e os registros do banco são evidências complementares. As tabelas atuais não identificam uma instância exclusiva de captura; essa correlação temporal não atribui toda escrita do intervalo de modo exclusivo ao novo PID nem comprova completude dos eventos. O endpoint de liveness foi verificado pela plataforma; não foi criada uma exposição pública só para consultar readiness.

## Validação do código-base

Na base `9976ea7b78c3ffcb5c7740a17c9325deffa47c8c`, sem alterações do código do observer em relação à versão testada anteriormente:

- [Pulse Phase 1 — run 38853345478](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38853345478): **584/584**, zero falhas ou cancelamentos.
- Nesse run, os dois cenários Docker passaram: DEFAULT_NON_ROOT e RAILWAY_ROOT_VOLUME; rede NONE, somente MOCK, observer UID/GID 1000 e shutdown SIGTERM exit 0.
- [Pulse SHADOW tests — run 38853345461](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38853345461): **493/493**, zero falhas ou cancelamentos.

As suítes têm sobreposição; não somar como testes independentes. A branch implantada difere da base somente pela ausência do manifest legado; o Dockerfile correto e o runtime foram também verificados no próprio Railway.

## Continuidade

Próximo bloco: medir/resolver a cobertura de **6 carteiras habilitadas com limite de 5 simultâneas**, incluindo rotação e evidência de subscriptions, antes de declarar cobertura completa. Não elevar o limite do provedor nem promover C para executar.

Lease distribuído, recuperação da fila após reinício, ACK/replay durável, backfill, limites de fila, gaps e métricas de latência continuam pendentes. Não marcar 24h transcorridas ou piloto aprovado com base no deploy. A primeira captura e o início formal do piloto de aceitação são marcos diferentes.

Atualizações futuras devem preparar e revisar um novo SHA da branch exclusiva, incorporando o código aprovado da `main` sem o manifest legado, e fixá-lo somente no observer. A `main` não é implantada automaticamente nesse serviço fixado. Não fundir a remoção de `railway.toml` de volta na `main`.
