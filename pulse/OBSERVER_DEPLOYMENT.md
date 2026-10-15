# Serviço permanente de captura — Pulse SHADOW

Este pacote prepara **um processo Node independente**, sem depender do navegador. Não é executor de trades e não conclui, sozinho, a etapa Captura Contínua. O código do Kronos e seu `railway.toml` não são usados para lançar esse serviço.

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
| `PULSE_EVENT_LOG=./data/pulse-events.jsonl` | Registro local dentro do volume |
| `PORT` ou `PULSE_HEALTH_PORT` | Porta HTTP; `PORT` tem precedência, padrão 8080 |

A verificação `npm run observer:check` lê o ambiente do processo, sem ler arquivo de credenciais, abrir feed, escrever no disco ou consultar banco. Retorna códigos fixos e presença de configuração, nunca valores de segredos. Seu sucesso não autentica credenciais, comprova um volume persistente nem mede uptime. O início real verifica se o log local pode ser aberto para append antes de assinar o feed.

O escape `PULSE_REQUIRE_REMOTE_PERSISTENCE=false` existe para investigação local explícita. Ele não é usado pelo Docker de produção nem pelo Compose; um processo sem remoto permanece sem readiness de captura. Configuração remota parcial é recusada mesmo nesse modo.

## Implantação concreta

- Repositório: `gabriellreiscantor/MoedaVerde`, branch `main`.
- Serviço independente: `pulse-shadow-observer`, **uma réplica** nesta etapa.
- Contexto de build: raiz do repositório.
- Dockerfile: `pulse/Dockerfile.observer`.
- Comando padrão da imagem: `node src/observer.mjs`, diretório `/app/pulse`.
- Volume persistente: `/app/pulse/data`, com permissão de escrita para o usuário `node` (UID 1000). Verificar a montagem e as permissões na hospedagem; o diretório criado na imagem não prova permissões de um volume montado.
- Healthcheck de implantação/liveness: `/health/live`.
- Readiness diagnóstico: `/health/ready`.
- Keep-alive/always-on: habilitado na hospedagem; não usar suspensão por inatividade.
- Encerramento: SIGTERM com período de drenagem de pelo menos 15 segundos.

No Docker Compose, o volume nomeado, o usuário não root, restart, filesystem somente leitura, tmpfs e limites já estão descritos em `pulse/docker-compose.observer.yml`. Esse arquivo requer um host Docker permanentemente disponível. Não executar o coletor permanente no workspace temporário e chamá-lo de hospedagem 24h.

O Docker usa `npm ci` e o lockfile. O teste do CI constrói a imagem real e a executa como mock com **rede desabilitada**, diretório de dados temporário, sem credenciais e sem banco. Testa liveness, readiness negativo, gravação de fixtures identificadas como `MOCK` e SIGTERM com saída 0. Isso é uma prova de empacotamento e lifecycle, não prova de feed real ou volume durável.

## Saúde e limites do pacote

`/health/live` informa que o processo HTTP responde. Não depende de um trade novo nem de uma chamada de banco por probe. `/health/ready` exige registry saudável, feed conectado, carteira selecionada, remoto configurado, ao menos uma submissão aceita pelo remoto e ausência de backoff de escrita. Sem primeiro evento escrito, retorna `AWAITING_FIRST_REMOTE_ACCEPTED_WRITE`; mock sempre retorna não pronto. Nenhuma rota revela carteira, UUID, segredo, payload de evento, saldos ou logs privados.

Readiness não prova ACKs de subscriptions, completude dos eventos, latência alvo, inserção de novas linhas em todos os POSTs, recuperabilidade da fila após reinício ou uptime de 24h. O sink usa ignore-duplicates; o contador histórico `remoteWritten` mede submissões aceitas, não uma contagem confirmada de inserções novas. Os POSTs têm timeout de cinco segundos cada e preservam retry com backoff. A gravação local existente ainda não tem replay completo após restart.

O observer usa o registry B/C já existente e o limite de cinco carteiras por conexão; não promove C nem amplia limites do feed. Mais de cinco habilitadas implica rotação e cobertura parcial, que deve ser resolvida/medida no bloco de cobertura. A detecção de processo duplicado com lease distribuído, fila durável com ACK/replay, backfill limitado, métricas de cobertura e piloto de 24h continuam pendentes nos blocos seguintes.

## Acesso à hospedagem

A busca de integrações em 15/10 encontrou Railway e Render disponíveis, mas não instalados/conectados. A conexão à conta de hospedagem é necessária para criar o serviço e verificar domínio, volume, variáveis e logs. Nenhum serviço pago, chave, compra ou conta foi criado nesta entrega. Após conectar, inspecionar primeiro o projeto existente e preparar um serviço separado do Kronos; não migrar nem sobrescrever sua configuração.

Documentação primária consultada em 15/10/2026: [Railway healthchecks](https://docs.railway.com/deployments/healthchecks), [volumes](https://docs.railway.com/volumes/reference), [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code). A documentação atual de Railway informa que novos serviços não devem usar os manifests legados `railway.toml`/`railway.json`; a configuração antiga do Kronos foi preservada. Configurar o novo serviço pela integração suportada ou por IaC própria após identificar o projeto correto.
