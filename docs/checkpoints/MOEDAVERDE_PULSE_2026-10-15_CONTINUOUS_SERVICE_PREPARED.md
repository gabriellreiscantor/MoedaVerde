# Pulse — Captura Contínua, preparação do serviço permanente

## Estado e autorização

Usuário autorizou iniciar Captura Contínua com “bora”, após o checklist de cinco blocos: serviço permanente, cobertura das carteiras, recuperação de falhas, integridade/métricas e piloto de 24h. Foco desta entrega: **preparar e testar o serviço do primeiro bloco**. Não marcar toda a fase pronta nem reiniciar a auditoria de BUY/SELL. A pesquisa anterior segue fechada em 5/5 no escopo SHADOW Metis registrado no checkpoint do gate; nenhuma operação real foi habilitada.

HEAD inicial reverificado: `c0485b74a7e248fbe684b9c0b11dc7efb7ecdf88`. Já existiam observer Node independente, listener PumpDev, sync por usuário/RLS, sink assíncrono e arquivos Docker. O manifesto Railway na raiz pertence ao Kronos. Não há AGENTS.md no inventário do repositório nem nas pastas ancestrais do workspace verificadas. Não houve delegação.

Inventário agregado do banco na auditoria inicial: uma B e cinco C habilitadas. Nas últimas 24h examinadas, 259 eventos PumpDev em quatro minutos distintos com registros, sem atingir o limite de 10000. Isso descreve uma amostra esparsa de eventos: não prova inatividade das carteiras ou um coletor desligado. Não há prova de 24h de cobertura. O observer limita cinco carteiras por conexão e preserva B/C/rotação; C continua OBSERVE_ONLY.

## Implementação

- `observer-service.mjs`: checagem pura do ambiente com saída redigida; produção exige remoto completo por padrão; mock recusa ambiente de nuvem; modo/provider/porta/host/intervalo validados. Um sucesso é somente configuração estrutural, não autenticação.
- Início real abre o log local antes de conectar ao feed, recusando armazenamento sem escrita com erro fixo. Mock/eventos e sinais são marcados como MOCK no log; mock não pode escrever na nuvem.
- HTTP de liveness e readiness separado, com resposta mínima, no-store e sem IDs/segredos/eventos. Readiness negativo em mock, registry inválido, feed desconectado, falta de primeira escrita aceita e backoff. Flags de 24h/ACK/ordens permanecem false.
- Lifecycle: SIGTERM/SIGINT fecha servidor de saúde, feed e sink. POSTs remotos com timeout de cinco segundos. Sem RPC/banco adicional no callback do feed ou nos health probes.
- Docker usa lockfile com npm ci, usuário node e healthcheck próprio. Compose exige persistência remota e mantém volume, filesystem somente leitura e limites.
- CI adicional constrói a imagem real e executa um smoke isolado com rede Docker desabilitada; sem envio de fixtures à nuvem, sem credentials e sem pipeline de ordens.

Não mudou schema/RLS, flags de negociação, categorias, regras de decisão, quantidade de subscriptions, integração Jupiter ou arquivos do Kronos.

## Testes e prova

Validação local final: **30 testes aprovados**, zero falhas ou cancelamentos, nos cinco arquivos do observer e nos testes existentes de decisão e normalização. Inclui oito novos cenários de serviço e um processo Node real em MOCK com HTTP, escrita local de fixtures identificadas, readiness 503 e encerramento SIGTERM/exit0. Os demais casos cobrem configuração incompleta, credenciais redigidas, conflito de porta, exceções sanitizadas, HEAD/métodos HTTP, cache e guardas do registry/sink existentes. Não houve fonte real consultada por esses testes.

Código publicado em main no commit [`c77717bf5e021549c04f45b5912f89b0c9bb4a4d`](https://github.com/gabriellreiscantor/MoedaVerde/commit/c77717bf5e021549c04f45b5912f89b0c9bb4a4d), com atualização condicional da referência, sem force push. O conteúdo do `railway.toml` do Kronos foi relido nesse commit e confirmado idêntico ao baseline.

Docker não está instalado no executor local. O build real e smoke do contêiner foram executados e aprovados no [CI Pulse Phase 1, run 38695657909](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38695657909), no SHA publicado. Job `observer-container` aprovado: `network=NONE`, `mock_only=true`, produção sem configuração bloqueada e `sigterm_exit=0`. As flags de captura 24h e ordens reais permaneceram false. No mesmo run, a suíte principal em Node 20 concluiu **581 testes, 581 aprovados, zero falhas ou cancelamentos**, e o smoke mock existente passou.

A suíte [Pulse SHADOW tests, run 38695657980](https://github.com/gabriellreiscantor/MoedaVerde/actions/runs/38695657980), também no mesmo SHA e em Node 22, concluiu **490 testes, 490 aprovados, zero falhas ou cancelamentos**. As duas suítes têm sobreposição; não somar as contagens como cenários distintos. O status Vercel do commit foi success, mas isso não hospeda o observer. Nenhum deploy de Edge Function era necessário nesta entrega. O registro posterior desta evidência altera apenas documentação, sem repetir testes de código já aprovados.

## Bloqueio concreto da hospedagem

Plugin Management encontrou Railway e Render disponíveis, ambos `installed=false`. Sem conexão, não é possível inspecionar a conta, criar serviço/volume ou verificar o runtime hospedado. Nenhuma tentativa de recuperar token, sessão, JWT, chave privada ou chave de backend foi feita. A preparação independente continuou; não iniciar cobrança por suposição.

Entrega implantável e campos necessários em [OBSERVER_DEPLOYMENT](../../pulse/OBSERVER_DEPLOYMENT.md). Após conectar hospedagem: inspecionar projeto e serviço correto; usar refs seguras para variáveis se disponíveis, sem recuperar/mostrar seus valores; verificar permissões do volume para UID1000 e keep-alive; publicar uma réplica separada do Kronos; verificar versão, liveness, readiness e logs. Só então iniciar a janela medida, sem inventar 24h já decorridas.

## Pendências preservadas

Bloco 1 continua **preparado, aguardando hospedagem e runtime**. Blocos 2–5 continuam pendentes: cobertura efetiva e limites, lease de instância, replay da fila/WAL após restart, backfill possível, dedupe/proveniência/gaps e distribuições de latência, teste de falhas e piloto medido. O contador remoto antigo representa submissões aceitas, não comprova que todos os POSTs inseriram linhas novas. Não declarar captura 24/7 por liveness ou por esta entrega de código.
