# MoedaVerde Pulse

## Captura Contínua — serviço permanente

O pacote do observer agora inclui checagem de ambiente sem expor credenciais, healthchecks HTTP, encerramento controlado e build Docker com lockfile. Preparação, implantação e limites: [OBSERVER_DEPLOYMENT.md](OBSERVER_DEPLOYMENT.md). Isso não comprova implantação nem cobertura 24h. O observer permanece SHADOW, sem ordens reais.

Subprojeto independente do MoedaVerde para **copy-flow scalping ultrarrápido de memecoins na Solana**.

> **Não confundir com o MoedaVerde Quant (+5m).**
>
> Pulse: big player compra → detectar → validar o mínimo → copiar rápido → acompanhar impulso → sair rápido.

Fonte de verdade:

- `/MOEDAVERDE_PULSE_SUPER_PROMPT.md`

## Estado atual — listener + discovery + shadow entry + Exit Engine V1

Implementado:

- listener PumpPortal por **uma única conexão WebSocket**;
- assinatura `subscribeAccountTrade` para várias wallets;
- normalização tolerante de eventos BUY/SELL;
- dedupe em memória;
- Hot Decision Engine sem consulta ao banco;
- medição `received → decision` em alta resolução;
- medição `source → received` quando o provider entrega timestamp;
- log append-only JSONL em cold path;
- persistência Supabase opcional e assíncrona;
- reconnect automático;
- keepalive;
- modo mock para validação offline;
- testes unitários;
- execução **SHADOW ONLY**. Nenhuma ordem real é criada;
- benchmark manual PumpDev × PumpPortal para a mesma wallet;
- scanner manual de 30s em PumpDev para descobrir wallets candidatas em lançamentos novos;
- ranking de candidatas por tamanho/frequência observados, sem previsão e sem autoaprovação;
- persistência dos scans e candidatas no Supabase;
- PASS real de wallet B criando entrada shadow;
- quote shadow V1 usando reservas pós-trade da bonding curve;
- Exit Engine V1 experimental com take profit, trailing, hard stop e time stop;
- persistência de MFE/MAE, tempo em posição e P/L shadow;
- execução real continua desligada.

Ainda NÃO implementado:

- cotação shadow validada contra uma rota realmente executável, incluindo taxas completas e latência;
- Exit Engine contínuo acoplado ao listener persistente (o V1 atual opera em janelas manuais);
- assinatura/envio de transações;
- dinheiro real.

## Estado do laboratório — 2026-10-09

- O backend SHADOW possui benchmark PumpDev com acompanhamento de saída na própria janela de observação, além do Exit Engine manual. A regra de saída **continua V1 experimental** (versões de deploy não representam estratégia nova).
- O gate de entrada só admite BUY de wallet **B**, limita a **3 mints reservados por janela** (incluindo posições já abertas) e mantém wallet **C** em observação. Reservas são mantidas até acabar a janela: política conservadora.
- O benchmark distingue **sinais PASS** de **entradas realmente cotadas** no campo shadow_quote_quality. Uma decisão PASS sem cotação PumpDev válida não é considerada trade.
- Entradas guardam amostras esparsas de reservas nos atrasos 0/50/100/250/500/1000/2000 ms. Um atraso sem tick compatível permanece MISSING_OBSERVATION.
- Saídas futuras guardam reservas do tick de fechamento SHADOW. O relatório reprecifica cada entrada hipotética na curva do **tick de saída original**, mas **não** reexecuta regras de saída nem produz cotação executável.
- Decimais de token assumidos como 6. Rede, prioridade, tips, slippage adicional e taxas de transferência **não validados**; cost_model_status permanece **PARTIAL**.
- Não inventar amostras. Precisamos validar dezenas de operações completas (30–100+ como amostra inicial), o que não garante vantagem financeira.
- Não é um serviço persistente 24/7: funções seguem sendo acionadas por janelas. **Sem ordens, sem carteira assinante e sem dinheiro real.**
- CI: executar node --test pulse/shadow-*.test.mjs na raiz do repositório. GitHub Actions em .github/workflows/pulse-shadow-tests.yml.

## Melhoria de descoberta — rotação experimental (2026-10-09)

- **Scanner PumpDev v3:** observa continuamente os lançamentos durante a janela de 30s, assina no máximo **4 tokens de trade simultâneos**, reservando uma vaga conservadora para o canal de novos lançamentos (o provedor anuncia 5 assinaturas anônimas, mas o escopo desse limite não está claro) e pode substituí-los por lançamentos novos após tempo mínimo de observação de 7s e intervalo mínimo entre trocas de 2s. É **amostragem parcial**, não leitura de todas as memecoins. Desinscrição precede a nova inscrição; contagens de assinaturas refletem comandos solicitados, não ACKs confirmados do provedor.
- A função registra cobertura em `pulse_scans.metadata.discovery_coverage`: lançamentos vistos, mints distintos solicitados, quantidade de rotações, rejeições/expiração de espera e proporção de cobertura. O campo `tokens_watched` agora conta o total distinto solicitado ao longo de toda a janela, podendo superar 5 **sem ultrapassar o limite simultâneo conservador**.
- **Benchmark PumpDev v16:** consulta a lista B/C habilitada, dá prioridade à categoria B e alterna as C entre janelas de 30s. Permanecem no máximo 5 wallets por execução. O `provider_status.probe_coverage` registra quantas B/C existiam e quantas foram efetivamente selecionadas.
- A categoria B **não** é prova de lucratividade, e o scanner continua sem aprovar automaticamente uma candidata para cópia. A abordagem só expande cobertura temporal/rotatividade e não aumenta a frequência de operações reais (continuam inexistentes).
- Sem nova execução da janela após estas versões, **não existe ganho de cobertura medido**. Compare o próximo scan com os registros anteriores: quantidade de lançamentos vistos, tokens únicos inscritos, eventos, candidatas recorrentes, erros de controle e oportunidades SHADOW.
- O fluxo não é monitoramento 24/7; as janelas manuais e os custos incompletos persistem. A API PumpPortal ainda não tem eventos pareados suficientes para declarar qual feed é mais rápido.

## Coletor persistente SHADOW — estágio de observação

**Entregue em código; não significa que um servidor 24/7 já esteja ligado.**
As Edge Functions e o Vercel continuam servindo às janelas de laboratório, banco e dashboard. Como um WebSocket permanente excede os limites temporais de Edge Functions, o coletor Node precisa de um **host próprio sempre ligado**. Ele é independente do Quant.

O arquivo de execução é `pulse/src/observer.mjs`; há um container isolado em `pulse/Dockerfile.observer` com configuração `pulse/docker-compose.observer.yml`.

Funcionamento:
- Feed **PumpDev** `subscribeAccountTrade` via websocket com reconexão exponencial, heartbeat e desinscrição antes de substituir wallets; no máximo **5 wallets simultaneamente**, B prioritária e C rotativa.
- No início e a cada 60 segundos, lê a lista habilitada B/C do Supabase usando **chave de servidor** e filtro de usuário; essa leitura **nunca** ocorre no callback de trade. Após 180s sem resposta válida, o coletor **remove todas as assinaturas** (fail closed). O estado de cada ciclo aparece nos health logs.
- Para eventos reais, grava registros de operações das wallets e decisões `PASS`/`SKIP` em log JSONL local; se URL/chave/id de usuário do Supabase forem configurados juntos, registra também `pulse_events` e `pulse_signals` no banco. Um erro de gravação remota usa retry com backoff e não duplica o JSONL.
- **Não grava novas entradas ou saídas em `pulse_shadow_trades`**. O motor contínuo de execução SHADOW/Exit Engine ainda não está conectado a esse worker: fica como próxima etapa. Os códigos e P/L das janelas manuais são independentes.
- **Não há assinaturas, ordens, carteira privada ou dinheiro real**. `PASS` significa somente sinal observacional no worker persistente, não operação feita.

**Instalação quando um host permanente estiver disponível** (não executar `docker compose` no Vercel, nem colocar chaves no GitHub):

```bash
cp pulse/.env.example pulse/.env
# Editar pulse/.env APENAS NO SERVIDOR:
# PULSE_MODE=shadow
# PULSE_PROVIDER=pumpdev
# PULSE_CONTINUOUS_SHADOW_ENABLED=true
# PULSE_SUPABASE_URL=https://seu-projeto.supabase.co
# PULSE_SUPABASE_BACKEND_KEY=(apenas uma credencial de servidor)
# PULSE_USER_ID=(UUID da conta dona das wallets)
docker compose -f pulse/docker-compose.observer.yml up -d --build
docker compose -f pulse/docker-compose.observer.yml logs -f
```

O exemplo acima **não contém chave alguma**. Configure uma única instância por usuário e proteja o ambiente de execução; valide em host próprio o consumo de rede, quotas do PumpDev, latência, gastos e recuperação após indisponibilidade. Os custos e a confiabilidade 24/7 **ainda não foram confirmados em produção**.

O modo mock local, sem credenciais do Supabase, fica disponível via `cd pulse && npm run observer:mock`; ele gera somente eventos artificiais de teste em log local, nunca resultados reais.

## Correção de orçamento das APIs — laboratório SHADOW (2026-10-09)

A documentação pública atual do PumpDev anuncia **5 assinaturas para a conexão anônima**. Antes desta revisão, o benchmark manual assinava **5 wallets + até 5 tokens de preço na mesma conexão**, sem orçamento global auditável; isso podia prejudicar o acompanhamento de preços e saídas SHADOW.

A partir da revisão:

- O **benchmark manual** reserva, conservadoramente, **até 3 wallets B/C + até 2 streams de trades dos tokens** por janela de 30 segundos (até 5 no total). Wallets B têm prioridade; as C continuam rotativas.
- O stream de um token só é solicitado se a entrada SHADOW possuir reservas válidas. Um unsubscribe precisa ser enviado com sucesso antes que seu slot seja considerado liberado.
- O banco `pulse_feed_benchmarks.provider_status.shadow_quote_quality` distingue PASS, entrada cotada, entrada sem reservas válidas e token sem stream de preço. O frontend apresenta esses motivos em vez de tratar todos como falta de oportunidades.
- O limite considera uma assinatura por wallet/token, mesmo que os comandos recebam listas. Isso é conservador; quotas efetivamente consumidas e confiabilidade precisam ser validadas contra respostas do provedor, não supostas pela conexão aberta.
- **Não há evidência de um novo fechamento v17+ até rodar uma janela autenticada.** Uma versão publicada não significa que um trade ou P/L tenha sido registrado.
- A decisão original permanece: **não contratar host 24/7 antes de demonstrar vantagem estatística em SHADOW**. O coletor persistente está preparado no código mas **não foi ativado** em infraestrutura paga. Sem ordem real.

## Etapa 2d — banca pequena sem reutilizar dinheiro de posições abertas (somente staging)

Implementação testada na branch `pulse-etapa2-staging-20261009`. A disponibilidade no site depende de deploy Vercel confirmado e o backend exige `pulse-shadow-report` incluindo `bankroll-audit.mjs`. O relatório `pulse-shadow-report` passará a expor `capital_audit`, e a seção SHADOW do painel mostrará a simulação **"Quanto renderia uma banca limitada?"**. Nenhuma tabela de dinheiro real ou chave privada foi criada.

- **Banca hipotética fixa** `0.20 SOL`, entradas em `0.01` e `0.02 SOL`, **uma posição de cada vez** e trava de perda acumulada `0.01 SOL` (5% da banca inicial, calculado depois da venda simulada). São parâmetros somente de estudo, não botões que autorizem execução.
- Para cada trade elegível, exige reservas de entrada zero-delay observadas, reservas da saída original, timestamp coerente, status `CLOSED`, decimal 6 e reconciliação do P/L original a `1e-7 SOL`. Trades sem provas são excluídos, nunca recebem ganho/perda inventado.
- Ordena trades por `entry_ts`; se uma posição ainda estaria aberta, **descarta oportunidades concomitantes**, não duplica os `0.20 SOL` da banca. Também informa exclusões por saldo insuficiente, duplicidade, dados inconsistentes e trava de perda.
- Recalcula a quantidade de tokens pela bonding curve para a entrada escolhida (não escala o P/L linearmente). No cenário Local desconta **0,5% no valor bruto da compra e da venda**, duas taxas-base de rede `0.000005 SOL` e duas prioridades **hipotéticas** `0.00005 SOL`, sem cobrar de novo a taxa da curva Pump.fun (já contida no retorno).
- O motor **não reexecuta gatilhos de saída** ao redimensionar stakes; usa a **mesma saída histórica original**. Não incorpora atraso, block inclusion, tx falhas/rent, Jito, streaming/RPC, token decimais verificados, queda de liquidez, MEV ou mudança de regras. Portanto o saldo final é **contrafactual**, não um backtest executável nem uma garantia de limite de perdas.

**Reprodução local independente (snapshot dos 31 trades, 30 válidos em 2026-10-09):** banca inicial de `0.200000 SOL`, entrada `0.010000 SOL` => saldo final contrafactual `0.204958371 SOL` com 30 trades e nenhuma sobreposição; entrada `0.020000 SOL` => `0.212939936 SOL` com 30 trades e nenhuma sobreposição. Os custos continuam incompletos e a cotação posterior do estudo da Etapa 2 resultou negativa para a subamostra com atraso observado. **Não usar esses saldos para habilitar live trading.**

**Etapa 2d.1 — confronto pareado da banca:** os cenários `paired_cases` usam **exatamente os mesmos IDs** elegíveis à observação de entrada posterior ao alvo 50ms. A primeira coluna de `cases` continua sendo os 30 trades a 0ms; **não compare esta amostra maior diretamente** com os 18 trades posteriores. Para cada stake (0,01/0,02 SOL), o relatório gera uma simulação para a amostra pareada a 0ms e outra com preço posterior observado, com saldo disponível, uma posição simultânea e interrupção de prejuízo independentes. Como os stops são simulados em saldo, os cenários podem fechar **quantidades diferentes** de operações (o de 0,02 SOL posterior parou depois de 12/18); isso faz parte da simulação de risco, não são dados ausentes. Valida 0,1 SOL do trade original contra snapshots `0ms` antes de incluir IDs; a cotação posterior também precisa coincidir com a curva e o preço do relatório. Um tick após a saída original é rejeitado.

Resultado para a banca hipotética de 0,2 SOL na amostra de 18 IDs comparáveis (09/10/2026):
- 0,01 SOL por trade: cenário a 0ms `+0.000049981 SOL` (18 aceitos); com cotação posterior observada `-0.010090489 SOL` (18 aceitos).
- 0,02 SOL por trade: cenário a 0ms `+0.001929793 SOL` (18 aceitos); com cotação posterior observada `-0.010040663 SOL` (**12 aceitos e trava de perda acionada**).
- Preços posteriores ocorreram em média aproximadamente 188ms após a origem do feed, não exatamente em 50ms. Não há execução confirmada, o EXIT original ainda é usado e taxas são hipóteses; esse estudo é só para isolamento de risco/viabilidade, não edge validado.

**Auditoria pareada de latência sobre 18 sinais elegíveis (apenas comparação retrospectiva):**

| Stake | 0ms, só 18 elegíveis (banca 0,20 SOL) | Cotação observada após alvo 50ms, mesma lista elegível | Trades aceitos no cenário atrasado |
| --- | --- | --- | --- |
| 0,01 SOL | +0,000049981 SOL | −0,010090489 SOL | 18/18; trava de perda atingida no último |
| 0,02 SOL | +0,001929793 SOL | −0,010040663 SOL | 12/18; 6 não operados após trava de perda |

No cenário atrasado, os sinais que faltam cotação são excluídos dos **dois** lados, não contabilizados como empate, lucro ou prejuízo. A carteira modelada pode aceitar menos operações em um braço da comparação por saldo/trava/concorrência, o que impede interpretações causais simplistas. A medição "50ms" significa primeiro tick após o alvo, não fill on-chain aos 50ms. **A saída permanece no tick original**; o resultado ainda não prova edge executável.

Após testes, fazer **uma só integração revisada à main** da branch de staging; confirmar separadamente o status Vercel e publicar a Edge Function com os módulos completos e JWT obrigatório.  Enquanto isso, produção permanece em `pulse-shadow-report v7` e `pulse-benchmark-feeds v18` e o site usa última build bem-sucedida. Não confundir branch com deploy.

## Etapa 2c — trilhas de reserva e replay de saída atrasada (SHADOW somente)

Publicado em 09/10/2026: `pulse-benchmark-feeds` **v18** captura `metadata.reserve_tape_v1` para cada entrada SHADOW a partir desta versão, sem modificar os antigos trades; `pulse-shadow-report` **v7** retorna `delayed_exit_replay`. O painel inclui **"E se entrássemos atrasados e vendêssemos depois?"**.

**Dados:** até **192 ticks** por trade, separados por mint/sinal, persistidos no campo JSONB do trade junto ao P/L original. Cada tick contém `delay_ms`, `observed_ts`, `v_sol_raw` e `v_tokens_raw`. A coleta parte do tick pós-compra visto no feed PumpDev; amostra ticks recebidos de `subscribeAccountTrade`/`subscribeTokenTrade`, não um livro de ordens completo nem timestamp de inclusão em bloco. A gravação marca `truncated` ao exceder o limite e `full_future_price_path_available=false`. Ticks inválidos/fora de ordem são descartados. O mapa de latência anterior de até 2,2s e as regras originais do Exit Engine permanecem intocados.

Para posições `CLOSED` numa janela, o benchmark agora mantém uma assinatura `subscribeTokenTrade` por até **5 segundos após a saída original** (ou até terminar a janela de 30s), tentando registrar a trajetória posterior. Durante esses 5s o slot conta no teto compartilhado **3 wallets + até 2 streams de token = 5 inscrições anônimas**; isso pode impedir outras coletas, o que deve ser observado nos diagnósticos. Ao final da janela os timers são cancelados; não alegar unsubscribe confirmado no servidor só porque enviamos o comando. O modo **lote supervisionado de 6 janelas** continua disponível para coleta de replay **mesmo após chegar a 30/30 trades**, mas nunca executa ordens e nunca roda continuamente sem um clique deliberado.

**Replay independente, no relatório read-only:**
1. Para atraso alvo 50/100/250/500ms, pega o primeiro tick realmente observado no intervalo `[alvo, alvo+250ms]`.
2. Recalcula tokens de compra com `shadow_stake_sol`, `entry_protocol_fee_rate` da própria operação e reservas observadas daquele tick; não reaproveita os tokens da entrada instantânea.
3. Só a partir dos ticks **estritamente posteriores** à entrada escolhida, reexecuta exatamente os critérios V1 (`HARD_STOP -8%`, `TAKE_PROFIT +12%`, `TRAILING ativa +6% e recuo 3p.p.`, `TIME_STOP >=20s quando <+2%`).
4. A primeira regra acionada em um tick observado resulta em `TRIGGER_OBSERVED_SPARSE_TICK`, valor P/L modelado e nova razão de saída, **sem custos externos de execução**.
5. Se faltarem ticks para entrada, pós-entrada ou saída, ou a trilha for truncada/inválida, devolve `NO_DELAYED_ENTRY_TICK`, `CENSORED_NO_POST_ENTRY_TICK`, `CENSORED_NO_EXIT_TRIGGER`, `TRUNCATED_TAPE`, etc. **Nunca inventa resultado final**. Saída possível em tick não observado pode alterar tudo; esse replay continua pesquisa esparsa, **não prova preenchimento executável, continuação real ou rentabilidade**.

**Amostra anterior:** os 30 trades do início de 09/10/2026 NÃO têm `reserve_tape_v1` e são relatados como `NO_RESERVE_TAPE`. Não migre nem gere trilhas sintéticas para eles. O novo replay só terá dados reais após novas janelas com o benchmark v18. Testes de lógica usam ticks artificiais estritamente como fixtures de código e não são registrados como resultados de mercado.

**Pendências ainda abertas na Etapa 2:** caminho completo de 20s para todos os cenários (o tail é apenas 5s), fills on-chain verificáveis, custo real de prioridade/Jito, tx falhas e rent de contas, cobertura de slots, backtest out-of-sample em mais carteiras, monitoramento contínuo somente depois de edge líquido. Nenhuma carteira privada, trade real ou servidor 24/7 foram habilitados.

## Etapa 2b — reprecificação por tamanho de entrada (SHADOW, não execução)

O relatório autenticado `pulse-shadow-report` **v6** retorna `stake_sensitivity`; o painel exibe **"E se cada entrada fosse menor?"** na seção SHADOW após **ATUALIZAR ANÁLISE**. Isso **não** configura stake para ordens reais ou para a captura SHADOW; trata-se somente de estudo retrospectivo.

O modelo reprecifica entradas de `0.01`, `0.02`, `0.05` e `0.10 SOL` usando **reserva de tokens + SOL do tick observado na entrada**, taxa da curva **1,25% na compra e na venda** e **reserva de saída observada no tick ORIGINAL da saída** (constante-produto Pump.fun). Não multiplica P/L por um fator, pois o price impact muda com a entrada. Verifica a aderência numérica da reprecificação de `0.10 SOL` ao P/L original antes de aceitar qualquer trade. Na comparação de entrada tardia, usa o primeiro tick com `target_delay_ms=50`, cujo atraso real médio era cerca de 188 ms, nunca uma ordem preenchida precisamente em 50 ms.

O cenário-padrão **Local** acrescenta 0,5% PumpPortal Local na compra e na saída bruta reprecificada, 2 × 0,000005 SOL de taxa-base da rede e 2 × 0,00005 SOL de **prioridade HIPOTÉTICA** (não medida). O relatório também disponibiliza somente taxa-base e alternativa Lightning 1% por lado. Tarifa PumpPortal é calculada antes de slippage e pode diferir na execução. A taxa da curva já estava no P/L; não se subtrai novamente. A Data API PumpPortal divulga custo de **0,01 SOL a cada 10.000 trades transmitidos** para `subscribeAccountTrade`/`subscribeTokenTrade` com API key, relevante para operação 24/7. Despesas Jito, contas/rent, gas de tx falha, RPC e streaming não estão precificadas.

**Verificação independente, 09/10/2026, snapshot sobre 30 SHADOW trades de 1 wallet/28 mints:**

| Stake simulada | 0ms: n=30, Local hipotético | Alvo 50ms: n=18, atraso mediano observado 182,5ms, Local hipotético |
| --- | --- | --- |
| 0,01 SOL | +0,004958371 SOL | −0,010090489 SOL |
| 0,02 SOL | +0,012939936 SOL | −0,018337487 SOL |
| 0,05 SOL | +0,035227840 SOL | −0,043895738 SOL |
| 0,10 SOL | +0,066875827 SOL | −0,089206257 SOL |

**Limitação científica crítica:** cada cenário de atraso dispõe de subamostra diferente. As duas colunas não são comparações pareadas; a comparação pareada completa exige restringir o 0ms aos mesmos 18 trades. P/L de 0ms supõe entrada no tick observado pelo feed, não assinatura/inclusão. Nenhum replay completo de Exit Engine é possível ainda com essas 30 operações porque não persistimos trilha completa de ticks pós-entrada. Esses 30 SHADOW trades são amostra inicial, não prova de vantagem estatística/executável. Não promover wallets nem ativar carteira real com base neste relatório.

## Etapa 2 — auditoria econômica por atraso e taxa de execução (somente pesquisa)

Publicada na função autenticada `pulse-shadow-report` **v5** e no painel **"Resultado econômico por rota e atraso"**, dentro da seção SHADOW. Não altera trades originais e não cria execução real.

**Dados de entrada:** as últimas 100 operações SHADOW sob RLS, `analyze(...).points` com atraso nominal, `latency_snapshots.delay_ms` efetivamente observado, `exit_reserve_snapshot_v1`, preço de saída modelado e `shadow_stake_sol`. Apenas `CLOSED` com reservas de saída observadas, cotação nominal de 0ms completa e consistência numérica com o P/L do banco entram na amostra auditada.

**Contabilidade sem dupla cobrança:** o P/L V1 já contém o impacto do trade na curva e **1,25% da Pump.fun na compra e venda** para a curva. A auditoria econômica só subtrai custos não modelados anteriormente. Pressupõe 2 transações (BUY + SELL) e uma assinatura em cada uma, cada uma custando **5.000 lamports = 0,000005 SOL** na taxa-base atual da Solana. A taxa de prioridade é **suposta**, não capturada de blockspace; taxas adicionais só se aplicam às rotas selecionadas:

- `BASE_NETWORK_ONLY`: nenhuma taxa extra de provedor; apenas 0,000010 SOL ao todo nas duas transações. **Não implica prioridade ou inclusão**.
- `LOCAL_PRIORITY_50K` (padrão visível): taxa PumpPortal Local **0,5%** sobre stake de compra + **0,5%** sobre valor bruto de venda estimado; prioridade **hipotética de 0,00005 SOL por lado**; rede-base 0,000005 SOL por lado. Não é cotação de API executável nem preço de mercado medido.
- `LOCAL_PRIORITY_JITO`: igual ao cenário Local, mais **tip hipotético 0,00001 SOL por lado**, ilustrativo; não comprovado como tip aceito em leilão.
- `LIGHTNING_PRIORITY_50K`: taxa PumpPortal Lightning **1% por lado** e a mesma prioridade/base **hipotéticas**. É um cenário alternativo, não cumulativo com o Local.

As fontes de tarifas: `https://pump.fun/docs/fees`, `https://solana.com/docs/core/fees`, `https://pumpportal.fun/fees/`, `https://docs.jito.wtf/lowlatencytxnsend/`. Tarifas/rotas mudam e exigem nova validação antes de operação real. Para valores muito pequenos, despesas fixas e percentuais não devem ser ignorados.

**Atraso efetivo:** um alvo nominal de 50ms utiliza o **primeiro tick observado a partir de 50ms**. O relatório mostra a mediana efetiva da amostra e o número de ticks aceitos vs. operações elegíveis. Cada cenário usa uma subamostra diferente, portanto o P/L de 0ms só deve ser comparado com o P/L tardio **das mesmas posições** (coluna "P/L original, mesmo grupo"). Um trade sem tick válido não vira zero ou perda inventada. A regra do Exit Engine **não é reexecutada** para uma entrada tardia; todos os contrafactuais usam a **mesma saída original**.

**Snapshot inicial de validação cruzada (09/10/2026, sujeito a novas amostras):**
- 30 trades com dados, 1 wallet, 28 mints; 30/30 custos `PARTIAL`; P/L imediato original: **+0,100876467 SOL**.
- Somente taxa-base de rede: **+0,100576467 SOL** (cenário de sensibilidade, sem prioridade).
- PumpPortal Local + prioridade hipotética: **+0,066875827 SOL** no preço imediato de referência; isso **não é viabilidade operacional comprovada**.
- Entre 18/30 trades com cotação posterior para alvo >= 50ms, atraso observado médio **188ms** e mediano **182,5ms**: P/L imediato das mesmas 18 posições **+0,031842158 SOL**, entrada posterior no mesmo tick de saída **−0,069464049 SOL** antes dos custos extras, **−0,08920626 SOL** com Local/prioridade hipotética.
- Não extrapolar os 18 trades para os 30 restantes e não afirmar execução exatamente em 50 ms; o resultado mais positivo em atrasos maiores tem amostragem muito pequena e enviesada.

**Ainda faltam para custo real:** rota selecionada e assinada, preço efetivamente executado/confirmado em cadeia, prioridade dinâmica, tips aceitos, taxa por falhas/retries, contas de token/rent, custo de stream/RPC, proteção contra slippage e impacto do atraso na *nova saída*; uma validação independente em mais wallets e outro período. **Sem orders, sem private keys, sem promessa de edge.**

## Coleta supervisionada — meta inicial de 30 operações SHADOW

O dashboard agora inclui um bloco **"Coleta supervisionada rumo a 30 trades"** na seção SHADOW. A coleta **não é ativada automaticamente**: o usuário autenticado deve clicar em **INICIAR LOTE SHADOW**, com a aba aberta e visível.

- Cada acionamento executa no máximo **6 janelas de benchmark de 30 segundos**, sequencialmente. Se houver posições SHADOW abertas, o lote pode chamar o **Exit Engine manual por outra janela de 30 segundos** antes de avançar. Somente uma janela de benchmark/exit do lote fica pendente de cada vez. O usuário pode clicar **PARAR APÓS A JANELA**; sair ou ocultar a aba interrompe novas janelas.
- Antes de iniciar, o front-end exige uma **wallet categoria B habilitada**. O lote **não** promove automaticamente candidatas do scanner, nem altera categorias, stakes, gatilhos ou taxas.
- Ao terminar cada janela, consulta as contagens `CLOSED` e `OPEN` diretamente do banco sob RLS e chama o relatório autenticado `pulse-shadow-report`. A meta preliminar **30/30 auditáveis** conta apenas trades distintos `CLOSED` com **reservas observadas do tick de saída** e **ao menos uma cotação de atraso modelada a partir de reservas observadas** (`modeled_exit_ready=true`, `valid_delay_points>0`). Dados artificiais, PASS/SKIP, entradas OPEN e saídas sem observação completa não contam.
- O relatório atual examina as **100 trades mais recentes**. A métrica auditável reflete esse recorte, enquanto o contador de `CLOSED` consulta o total do banco. Com muito mais de 100 trades, o recorte precisa ser ampliado para uma contagem exaustiva.
- **30 operações auditáveis não significam 30 trades com custos completos ou lucro comprovado.** O modelo ainda é `PARTIAL`, inclui cenário no mesmo tick de saída e não simula execução on-chain. São evidências para pesquisa inicial, não autorização de operações reais.
- Se uma janela receber zero compras elegíveis, o lote registra a ausência e segue até o limite; **não gera trades fictícios**. Caso o feed/relatório falhe, interrompe a coleta sem prosseguir silenciosamente.
- Um lote **não é 24/7**. Não requer contratar servidor, mas precisa que o navegador esteja aberto. Com poucas wallets B habilitadas, podem ser necessários muitos lotes ou mais descobertas/validação humana de candidatas. O critério não é simplesmente quantidade de memecoins em alta.
- O Quant permanece completamente separado. Nenhum envio ou assinatura de ordem real é habilitado.

## Rodar localmente

Requer Node.js 20+.

```bash
cd pulse
npm install
npm test
npm run mock
```

Para stream real, configurar as variáveis do `.env.example` no ambiente do processo. Não colocar secrets no repositório.

## Hot path atual

```text
WebSocket message
→ timestamp monotônico imediatamente
→ parse/normalize
→ dedupe
→ wallet lookup em Map
→ freshness gate
→ PASS/SKIP
```

O log e o Supabase ficam fora do caminho crítico. O listener não espera escrita em disco/banco para decidir.

## Providers e discovery

PumpPortal continua como feed de wallet monitorada e referência de benchmark.

PumpDev foi adicionado como segundo feed. O Pulse compara PumpDev × PumpPortal na mesma wallet para medir chegada real do mesmo evento.

O scanner de discovery usa PumpDev em modo anônimo/shadow: assina `subscribeNewToken`, acompanha até 5 tokens recém-lançados via `subscribeTokenTrade`, ignora o creator da própria moeda e ranqueia outras wallets por compras observadas. O score é apenas triagem de atividade/tamanho; não prevê lucro e não promove automaticamente uma wallet para copy.

As APIs internas/reverse-engineered do Pump.fun ficam como camada futura de enrichment/qualificação. Elas não entram no hot path e não são tratadas como dependência estável até serem validadas ao vivo.

## Exit Engine V1 experimental

Regras iniciais de laboratório:
- take profit: +12% líquido modelado;
- trailing: ativa em +6% e sai após devolução de 3 p.p.;
- hard stop: -8%;
- time stop: 20s quando o resultado líquido ainda está abaixo de +2%.

Esses números são parâmetros experimentais para gerar amostra, não parâmetros validados nem instrução de execução real. O custo atual inclui fee da bonding curve e price impact modelado; network fee, priority fee e tips ainda não estão completos.

## Segurança

- nenhum segredo no código;
- nenhuma chave privada;
- nenhuma execução real;
- backend key opcional só por variável de ambiente de servidor;
- o projeto atual do Quant não é importado nem modificado.


## Dashboard separado

O Pulse possui interface própria em `/pulse/`, separada do dashboard Quant.

Ela usa a mesma autenticação Supabase do MoedaVerde, mas consulta apenas o namespace Pulse:
- `pulse_wallets`
- `pulse_events`
- `pulse_signals`
- `pulse_feed_benchmarks`
- `pulse_scans`
- `pulse_wallet_candidates`

O dashboard mostra status de feed por recência de eventos, sinais PASS/SKIP, wallets monitoradas, auditoria do stream e métricas reais de latência. Ele é cold path e nunca participa da decisão do listener.

O dashboard Quant recebeu um seletor `QUANT | PULSE` para alternar entre os dois ambientes sem misturar estado operacional.

## Etapa 2e — auditoria de lacunas de evidência (somente SHADOW)

O relatório `pulse-shadow-report` expõe `phase_two_evidence` com critérios transparentes, sem aprovar negociação real. As métricas são derivadas do histórico autenticado limitado aos últimos 100 trades, dos snapshots observados, da auditoria econômica, do replay de saída e do status de custos do banco. O painel mostra em **Etapa 2 · Evidências**: amostra auditável; número de wallets e dias independentes; trilhas de reservas; gatilhos de saída reexecutados; taxas completas declaradas; cotações posteriores ao alvo de 50ms.

Metas provisórias de **COLETA, não significância estatística**: 100 operações auditáveis, 3 wallets, 3 dias UTC independentes, 30 trades com tape não truncado, 20 saídas com gatilho observado em atraso nominal de 50ms, 100 trades com custo declarado completo e 30 preços posteriores observados. Mesmo cumpridas, `stage2_completed=false` e `approved_for_real_money=false`: faltam cotações executáveis/confirmadas, custos de execução e validação independente, além da autorização explícita.

O painel não deve chamar resultado de lucro real; tem que exibir a mediana observada da coorte 50ms e o P/L do cenário Local como **hipótese**; não misturar os 18 trades tardios com os 30 imediatos. Nenhum secret, ordem ou modificação de histórico ocorre nesta auditoria. Testes bloqueiam promoção mesmo quando todos os contadores artificiais são preenchidos.

## Correção de UX da campanha SHADOW (outubro de 2026)

No carregamento inicial do painel, o relatório SHADOW era consultado mas a contagem da campanha `campaignClosed`/`campaignQualified` e o modo `replayMode` só eram sincronizados ao clicar em **INICIAR LOTE**. Isso fazia aparecer `— / 30`, um botão com nome antigo e título estático mesmo com 31 trades visíveis. O painel agora reaproveita o relatório autenticado da tela para consultar as contagens reais CLOSED/OPEN, atualizar a campanha, mostrar o nome adequado da coleta de replay quando a meta for atingida, e oferecer um atalho até a auditoria. Falhas de relatório/contagem devem aparecer no estado da campanha, sem preencher números inventados. O gatilho permanece supervisionado e somente SHADOW.

## Etapa 2f — diagnóstico de cotações ausentes e espaço para streams (SHADOW)

Nos 12 benchmarks supervisionados de 10/10/2026, o primeiro grupo criou 1 trade com 21 ticks; o segundo grupo teve 1 PASS sem entrada porque o PumpDev forneceu `vTokensInBondingCurve` mas **omitiu `vSolInBondingCurve`** no BUY. Isso é ausência de evidência econômica, não erro a ser corrigido fabricando preço nem buscando preço de um token diferente. Entradas continuam sendo aceitas somente com as duas reservas positivas e finitas do evento PumpDev para aquela transação. A versão nova agrega **contagem por motivo** no resultado `shadow_quote_quality.missing_quote_reasons` e apresenta o motivo no resumo do benchmark do dashboard.

A seleção por janela reduz o máximo de 3 para **2 wallets**, priorizando a(s) B já qualificadas e uma C rotativa (quando há uma B). O limite de assinaturas anônimas permanece **5**, reservando no mínimo **3 slots para tokens**, em vez de 2 quando eram observadas três wallets. C permanece `SKIP/OBSERVE_ONLY`: não há promoção automática, não há novo sinal PASS C e não há ordens reais. Essa troca reduz cobertura simultânea de C em favor da qualidade de trilhas da B; por si só, não garante mais entradas, maior velocidade ou rentabilidade. A rotação C mantém observação ao longo de janelas sucessivas.

## Etapa 2g — consolidação do modelo de entrada e das classes de custo (SHADOW ONLY)

A auditoria de eventos reais revelou que alguns PASS sem `vSolInBondingCurve` têm `quoteMint` diferente de WSOL e `quoteTokenDecimals=6`, com apenas `vQuoteInBondingCurve` da moeda de cotação alternativa; outros eventos usam `source=pumpswap` e reservas de pool. **Nenhum desses casos representa uma reserva SOL de bonding curve**. A auditoria anterior classificava todos como `MISSING_VSOL`, de forma excessivamente genérica. O motor agora rejeita explicitamente `UNSUPPORTED_QUOTE_MINT`, `UNSUPPORTED_QUOTE_DECIMALS` e `UNSUPPORTED_POOL_MODEL`, sem transformar compras de outro token ou PumpSwap em ordens SOL fictícias.

O único alias permitido é `vQuoteInBondingCurve` no PRÓPRIO evento quando o emissor identificar `quoteMint=So11111111111111111111111111111111111111112` (WSOL), `quoteTokenDecimals=9`, `vSolInBondingCurve` ausente e reservas positivas/finita. Se ambas estiverem presentes e discordarem, recusar. O modelo de entrada é uma função pura testada, preserva a formulação histórica da curva e grava `reserve_evidence_source`, para auditoria; os mesmos filtros valem para os ticks de preço e as marcações de saída. **Não existe fallback entre pools, precificação por market cap ou uso retroativo de observações futuras.** Eventos legados sem quote mint declarado e com vSol explícito continuam permitidos pela regra antiga, classificados como `VSOL_FIELD`.

A auditoria read-only `cost_ledger` reconcilia campos persistidos das taxas de entrada/saída e o P/L original (tolerância 1e-7 SOL). Separa taxa de curva **registrada no MODELO** (incluída no P/L original e não comprovada como paga on-chain), taxa hipotética Local (0,5% em cada perna) e taxas-base/prioridade hipotéticas (0,000005 + 0,00005 SOL por perna). Nenhuma taxa da curva pode ser descontada duas vezes. Custos reais de falha/retry, MEV, rent, inclusão, RPC e Jito permanecem `UNKNOWN`. Trade sem dados ou reconciliado incorretamente fica fora do agregado em vez de receber zero. O painel informa contagem de exclusões, valores por tipo e desconhecidos. Valores de referência não são taxas executadas.

Critério para ENCERRAR **IMPLEMENTAÇÃO** da Etapa 2: cenários de PASS B, SKIP C, cotação SOL, alias WSOL comprovado, reservas ausentes, quote não-SOL e pool não suportado passam nos testes; auditoria de custos reproduz histórico sem divergências; função ativa e Vercel publicado. O estágio de VALIDAÇÃO econômica continua aberto na Etapa 5. Nunca promover automaticamente para dinheiro real.

## Etapa 3 — Exit Engine V2 experimental, primeira entrega (SHADOW, 2026-10-10)

Duas rotas de observação — benchmark de entrada com saída na janela e `pulse-exit-window` manual — passam a importar cópias verificadas do **mesmo módulo puro `exit-engine-v2.mjs`**. Ambas exigem `getQuoteReserveEvidence` com reserves SOL/WSOL válidas; recusam cotação em outro token, pool PumpSwap (modelo não implementado), valores não finitos, marcações antes da entrada e marcações repetidas/fora de ordem. Não há cotação fallback, consulta RPC no hot path nem venda de verdade. O relatório de janela informa ticks de saída rejeitados por motivo e a versão `EXIT_V2_EXP`; o benchmark registra contagem de marcas válidas/rejeitadas.

**Regras preservadas**, sem fitting: hard stop -8%, TP +12%, trailing ativa +6% e recua 3 p.p., time stop 20s se P/L modelado estiver abaixo de +2%. MFE/MAE persistidos, tanto fechadas quanto abertas. `Number(null)` não transforma histórico ausente em MFE = 0. O time stop só pode ser observado sobre um tick de reservas; **não existe execução a tempo real de 20s garantido, tampouco preenchimento executável**. Snapshot `exit_reserve_snapshot_v1` e campos de P/L mantêm formato antigo para análise de latência. Cost model fica `PARTIAL`.

Melhoria de integridade no manual: ao persistir, somente UPDATE de posição ainda `OPEN` (filtro adicional), de modo a não sobrescrever fechamento anterior. Ignora evento de assinatura idêntica à entrada. O histórico V1 permanece intacto; novas saídas são versionadas V2. Os dois módulos espelhados devem permanecer byte a byte idênticos; testes asseguram isso. Não ajustar thresholds olhando poucos trades. Etapa 3 **iniciada, ainda não encerrada**: falta medir funcionamento em novos trades reais de observação e limites/gaps de dados, além de eventual watchdog persistente só após evidência econômica da Etapa 5.

## Etapa 3 — persistência verificada e auditoria explícita do Exit V2 (2026-10-10)

O Exit manual agora utiliza compare-and-set: toda atualização é condicionada à mesma `user_id`, `id`, `status=OPEN` e **`last_mark_ts` original** da leitura da janela. `PATCH` exige `Prefer: return=representation` e confirma que **exatamente o ID esperado** foi atualizado; um HTTP 2xx que atualizou 0 linhas não é registrado como fechamento. Em caso de conflito de janela simultânea, retorna `409 EXIT_STATE_CHANGED_DURING_WINDOW`, com contagens de posições de fato persistidas e fechamentos observados sem commit, sem sobrescrever a operação concorrente. Também recusa mints OPEN duplicados, para não silenciar um dos trades no mapa. Nenhuma nova permissão no banco, chave ou trigger SQL.

`pulse-shadow-report` inclui `exit_v2_readiness`, uma auditoria read-only sobre a amostra autenticada dos últimos 100 trades. Separa `EXIT_V1_EXP` dos novos `EXIT_V2_EXP`, conta fechamentos V2 com snapshots observados e marks, operações OPEN sem preço e reservas tapes existentes. Nunca converte trades V1 em V2, perdas não observadas em lucro/prejuízo nem snapshot de preço em execução real. O painel exibe **Etapa 3 · Exit Engine V2**, estado inicial “AGUARDANDO PRIMEIRA SAÍDA” até existir evidência no banco; sem simulação 24/7. A auditoria V2 *técnica* não declara a Etapa 5 de validação econômica concluída.

## Etapa 3 — auditoria de cobertura e scanner SOL (2026-10-10)

A ausência de BUY da única B nas seis janelas SHADOW de 10/10/2026 não prova inatividade na blockchain. O novo `wallet_samples` do relatório autenticado audita exatamente as seis últimas janelas, respectivas wallets selecionadas, BUY/SELL observados e a idade do scanner. Sem acesso a uma fonte devolve `DATA_UNAVAILABLE`, não zero. C permanece `OBSERVE_ONLY`, não gera PASS; candidatas recentes com scans/mints suficientes continuam só `REVIEW_ONLY`. O botão no registry vai para a seção de scanner sem iniciar coleta, preservando supervisão. A amostra não equivale a monitoramento 24/7.

O scanner só soma volume de BUY quando `quoteMint` prova WSOL, `quoteTokenDecimals=9` quando informados e a quantia é finita e positiva. Transações denominadas em outro token não viram `buy_sol_total` fictício; contagem `unverified_sol_buy_quotes` no scan. Inscrição anterior **apenas no registry C** permanece inalterada. Não alterar categorias B, thresholds de exit ou ordens reais sem validação independente.

### Integridade do escopo temporal no diagnóstico das wallets

Janelas antigas fora da consulta dos eventos (36 horas) não são avaliadas como "sem BUY"; a auditoria as exclui e informa ausência de janelas recentes. Se o limite de 1.000 eventos da consulta for alcançado, a evidência se torna `DATA_UNAVAILABLE` para não classificar incorretamente uma wallet como sem BUY. Isso é um guard de amostragem, não descoberta contínua.

## Etapa 3 — fechamento técnico do V2 (hardening adicional)

Uma função SHADOW de saída que utiliza service role **não confia** no `sub` de um JWT apenas decodificado; agora valida a identidade com `/auth/v1/user` antes de carregar ou atualizar posições. Erro de autenticação recusa a janela (401 ou 503), sem acesso a tabelas com service role. O monitor manual busca até quatro OPEN para detectar e recusar cardinalidade acima do limite de três (409), não seleciona silenciosamente os primeiros três. Sem posições, devolve vetor de fechamentos vazio e contagem zero.

O núcleo de avaliação V2 rejeita `txType` explicitamente não-BUY/SELL, assinatura da própria entrada e assinaturas recentes repetidas, mesmo que sejam entregues duas vezes com timestamps diferentes pelo feed. Se o feed declarar `tokenDecimals` diferente dos seis assumidos pelo modelo, rejeita o tick. Marcas válidas registram primeiro tick, maior intervalo sem preço, atraso do primeiro tick e atraso observado do time stop. Tapes e marcas continuam esparsos; número de gaps >5s é um alerta de cobertura, **não prova stop atingido nem preenchimento on-chain**. A regra de time stop segue em 20s, só reage quando um tick posterior observado apresenta preço válido.

Fechamento técnico NÃO significa experiência contínua 24/7, nem lucro líquido comprovado. O gate de evidência exige novas saídas `EXIT_V2_EXP` efetivamente persistidas com reservas e marcas e não opera dinheiro real. 

