# SUPER PROMPT MESTRE — MOEDAVERDE PULSE
## Subprojeto independente de copy-scalping ultrarrápido em memecoins Solana

> # ⚠️ LEIA ANTES DE QUALQUER AÇÃO
>
> **ESTE DOCUMENTO É DO MOEDAVERDE PULSE. NÃO CONFUNDIR COM O MOEDAVERDE QUANT/TRADING +5 MINUTOS JÁ EXISTENTE.**
>
> O **MoedaVerde Quant** atual trabalha com Hezilex, Agent Windows, previsão +5m, modelos, regimes, RSI/EMA, Expert Router, post-mortem e execução DEMO.
>
> O **MoedaVerde Pulse** é OUTRO SISTEMA, com outra tese, outro motor, outro risco, outro histórico e outra arquitetura operacional.
>
> **NÃO reutilizar regras de entrada do Quant no Pulse. NÃO colocar RSI/EMA/Kronos/Mean Reversion/Trend/Breakout no caminho crítico do Pulse. NÃO tentar “prever a memecoin”.**
>
> A tese do Pulse é simples:
>
> **BIG PLAYER CONFIÁVEL COMPROU → DETECTAR O MAIS RÁPIDO POSSÍVEL → VALIDAR O MÍNIMO NECESSÁRIO → COPIAR A COMPRA COM NOSSA WALLET → PEGAR O IMPULSO → VENDER RÁPIDO.**
>
> Velocidade faz parte do edge. O sistema deve ser desenhado para reduzir ao mínimo absoluto a latência controlável por nós.
>
> Este arquivo é a fonte de verdade do subprojeto Pulse. Se uma conversa futura tentar transformar isso em outro robô preditivo, volte a este documento.

---

# 0. STATUS INICIAL DO SUBPROJETO

Estado na criação deste documento:

- nome: **MoedaVerde Pulse**
- ecossistema: **Solana**
- foco: **memecoins / fluxo de big players**
- estratégia: **copy-flow scalping ultrarrápido**
- execução real automática: **NÃO habilitada nesta fase**
- primeira fase: **SHADOW / simulação fiel**
- hot path: **ainda a construir**
- carteira Pulse: deve ser separada do MoedaVerde Quant
- banco/histórico: separado logicamente do Quant
- objetivo imediato: provar que copiar determinadas wallets com nossa latência, nossos custos e nossa saída gera edge líquido

---

# 1. O QUE É O MOEDAVERDE PULSE

O Pulse é um sistema orientado a eventos.

Ele NÃO tenta descobrir qual moeda vai subir.

Ele observa wallets de traders/big players previamente selecionados e reage quando elas compram.

Fluxo conceitual:

```
BIG PLAYER BUY
      ↓
evento on-chain / stream
      ↓
Pulse recebe
      ↓
checagem mínima em memória
      ↓
PASS / SKIP
      ↓
BUY da nossa wallet
      ↓
monitoramento ultrarrápido da posição
      ↓
TAKE PROFIT / TRAILING / TIME STOP / HARD STOP
      ↓
SELL
```

A inteligência principal está em:

1. **quem copiar**;
2. **se ainda dá tempo de copiar**;
3. **como sair rápido sem devolver o movimento**.

Não está em “estudar a moeda”.

---

# 2. TESE CENTRAL — NÃO INVENTAR A RODA

A hipótese que queremos testar é:

> Alguns big players entram cedo em memecoins que recebem forte impulso logo depois. Se detectarmos a compra suficientemente rápido, copiarmos com baixa latência e sairmos antes de devolver o movimento, podemos capturar uma fração repetível desse impulso.

Portanto:

- não esperar previsão;
- não esperar consenso de modelos;
- não fazer análise técnica pesada;
- não consultar LLM;
- não esperar dashboard;
- não fazer round-trip no Supabase antes da ordem;
- não depender de navegador;
- não depender de clique em site;
- não aguardar o big player vender para podermos sair.

O Pulse deve ser **reativo**, não preditivo.

---

# 3. PRINCÍPIO Nº 1: VELOCIDADE

O hot path deve ser o menor possível.

Fluxo correto:

```
EVENTO RECEBIDO
→ DEDUPE
→ WALLET AUTORIZADA?
→ FILTRO MÍNIMO
→ PASS/SKIP
→ PREPARAR/ASSINAR
→ ENVIAR
```

Logs, banco, dashboard, analytics e post-mortem acontecem **em paralelo ou depois**.

Fluxo ERRADO:

```
evento
→ Supabase
→ API
→ análise pesada
→ modelo
→ dashboard
→ outra API
→ executor
```

Se uma informação não for indispensável para decidir o trade naquele instante, ela não pertence ao hot path.

---

# 4. BUDGET DE LATÊNCIA

A arquitetura deve medir cada etapa individualmente.

Timestamps obrigatórios:

- `source_event_ts`
- `received_ts`
- `decision_ts`
- `build_start_ts`
- `signed_ts`
- `submitted_ts`
- `signature_seen_ts`
- `confirmed_ts`
- `exit_trigger_ts`
- `exit_submitted_ts`
- `exit_confirmed_ts`

Métricas derivadas:

- source → received
- received → decision
- decision → signed
- signed → submitted
- submitted → seen
- total detection-to-submit
- total detection-to-confirm
- exit trigger-to-submit
- exit trigger-to-confirm

Meta arquitetural:

- decisão local: preferencialmente **sub-milisegundo a poucos ms**
- nenhuma consulta remota obrigatória antes de PASS/SKIP, salvo a própria fonte do evento/quote necessária
- tudo que puder ser pré-carregado deve ficar em memória

Nunca afirmar que o sistema é “rápido” sem apresentar essas métricas.

---

# 5. COMPONENTES DO SISTEMA

## 5.1 Wallet Registry

Lista das wallets que podem gerar sinal.

Cada wallet deve ter:

- address
- alias
- categoria
- enabled
- stake multiplier
- max latency permitida
- regras de entrada específicas opcionais
- notas
- data de inclusão
- histórico de sinais

Categorias iniciais simples:

- **A** — prioridade máxima
- **B** — copiar com regras normais
- **C** — observação / shadow
- **BLOCKED** — nunca copiar

No início, essa categorização pode ser manual.

**Não é obrigatório machine learning para isso funcionar.**

---

## 5.2 Event Listener

Responsável por receber o mais cedo possível:

- BUY da wallet monitorada
- SELL opcionalmente
- mint/token
- quantidade
- SOL gasto
- assinatura/tx
- pool/venue quando disponível
- timestamp

Primeira versão pode usar um provedor de stream confiável.

O design deve permitir trocar o provedor sem reescrever o executor.

Interface conceitual:

```ts
type WalletTradeEvent = {
  wallet: string
  mint: string
  side: "BUY" | "SELL"
  solAmount?: number
  tokenAmount?: number
  signature: string
  pool?: string
  sourceTs?: number
  receivedTs: number
}
```

---

## 5.3 Hot Decision Engine

Este é o coração rápido.

Deve operar apenas com dados já em RAM sempre que possível.

Perguntas mínimas:

1. wallet está habilitada?
2. é BUY?
3. assinatura/evento já foi processado?
4. mint está bloqueado?
5. já temos posição nesse mint?
6. chegamos dentro do atraso máximo?
7. preço/impacto/slippage ainda está dentro do permitido?
8. liquidez/execução básica é possível?
9. limite de risco permite nova posição?

Se SIM:

**GO**

Se NÃO:

**SKIP**

Nenhuma análise técnica pesada.

---

# 6. FILTRO DE ENTRADA: MÍNIMO NECESSÁRIO

O filtro existe para impedir erro óbvio, não para virar um modelo preditivo.

Pode incluir:

- wallet autorizada;
- evento recente o bastante;
- token negociável;
- rota/pool conhecido;
- liquidez mínima operacional;
- slippage máximo;
- price impact máximo;
- não ter corrido além do limite desde o evento detectado;
- não estar em denylist;
- posição simultânea dentro do limite;
- saldo suficiente;
- circuit breaker não acionado.

Regra de ouro:

> Se um filtro leva tempo demais e não reduz risco materialmente, retire-o do hot path e faça-o antes ou depois.

---

# 7. ENTRADA

Quando um BUY autorizado chegar:

1. capturar evento;
2. deduplicar;
3. verificar regra em memória;
4. obter/usar rota de execução;
5. construir transação;
6. assinar localmente;
7. enviar imediatamente;
8. iniciar monitor da posição;
9. registrar tudo de forma assíncrona.

A entrada deve usar **nossa própria wallet Pulse**.

Nunca custodiar chave privada em:

- frontend;
- navegador;
- Supabase público;
- GitHub;
- logs;
- prompt;
- banco sem proteção adequada.

---

# 8. MOTOR DE SAÍDA

Não precisamos copiar o SELL do big player.

Nosso objetivo é capturar o impulso e sair.

O Exit Engine deve suportar regras simples e extremamente rápidas:

## 8.1 Take Profit

Exemplo conceitual:

```
lucro líquido >= alvo
→ SELL
```

O alvo deve considerar taxas e slippage.

---

## 8.2 Trailing Profit

Exemplo:

```
entrou
→ sobe
→ ativa trailing
→ registra máximo
→ recua X% do máximo
→ SELL
```

Esse é um dos mecanismos principais para tentar não devolver todo o movimento.

---

## 8.3 Time Stop

Memecoin de impulso que não anda rápido pode não ser o trade que queremos.

Exemplo:

```
não atingiu impulso mínimo dentro de N segundos
→ SELL
```

---

## 8.4 Hard Stop

```
queda líquida >= limite
→ SELL imediato
```

Sem martingale.

Sem “esperar recuperar”.

---

## 8.5 Emergency Exit

Pode ser acionada por:

- erro grave de liquidez;
- comportamento anormal;
- falha de rota;
- circuit breaker;
- risco de posição.

---

# 9. LUCRO TEM QUE SER LÍQUIDO

Nunca usar apenas variação bruta do token.

Sempre calcular:

```
PnL líquido =
valor recebido na venda
- valor gasto na compra
- fees
- priority fees
- tips
- slippage realizado
- custos de execução aplicáveis
```

O Pulse pode acertar a direção e mesmo assim perder dinheiro.

Portanto, todo backtest/shadow deve usar custo realista.

---

# 10. SHADOW MODE — PRIMEIRA FASE OBRIGATÓRIA

Antes de qualquer dinheiro real automático:

1. ouvir wallets reais;
2. detectar o evento real;
3. medir nossa latência real;
4. consultar o preço/rota que teríamos conseguido naquele instante;
5. simular a entrada;
6. rodar o mesmo Exit Engine;
7. simular saída;
8. descontar custos;
9. produzir P/L líquido;
10. registrar o trade como shadow.

Importante:

**NÃO usar o preço que o big player conseguiu como nosso preço.**

O shadow precisa responder:

> “Com a NOSSA latência e a NOSSA execução possível, esse trade teria dado dinheiro?”

---

# 11. O QUE O SISTEMA PODE APRENDER — E O QUE NÃO PRECISA

Aprendizado NÃO é requisito do núcleo.

O Pulse não precisa aprender:

- “qual memecoin é boa”;
- RSI;
- EMA;
- padrões de candle;
- tendência tradicional;
- previsão +5m;
- fundamentos da moeda.

Opcionalmente, depois que tivermos dados, podemos usar histórico para:

- promover/rebaixar wallets A/B/C;
- descobrir atraso máximo aceitável por wallet;
- ajustar take profit;
- ajustar trailing;
- ajustar time stop;
- ajustar stake multiplier;
- bloquear wallets que parecem boas no site mas são ruins para quem chega depois.

Isso é **otimização**, não a tese central.

---

# 12. HOT PATH VS COLD PATH

## HOT PATH

Deve conter somente:

- listener;
- dedupe;
- wallet lookup em RAM;
- filtros mínimos;
- quote/route estritamente necessária;
- builder;
- signer;
- submitter;
- position watcher;
- exit trigger;
- exit submitter.

## COLD PATH

Pode conter:

- Supabase;
- dashboard;
- relatórios;
- análise de performance;
- ranking;
- gráficos;
- post-mortem;
- alertas;
- auditoria;
- configuração;
- pesquisa;
- otimização histórica.

Hot path nunca deve depender do cold path para continuar operando.

---

# 13. TECNOLOGIA

Princípio: escolher pela latência e confiabilidade, não por preferência.

Sugestão inicial:

- hot path: serviço dedicado, preferencialmente **Rust** se a medição justificar;
- protótipo pode usar tecnologia mais rápida de desenvolver, desde que instrumentada;
- stream: provider substituível;
- execução: Solana on-chain;
- assinatura: local;
- submit: RPC/relayer de baixa latência;
- banco: Supabase fora do hot path;
- dashboard: pode reaproveitar ecossistema MoedaVerde;
- deploy: servidor próximo da infraestrutura do stream/submitter, definido por benchmark.

Não gastar semanas reescrevendo em Rust sem primeiro medir onde está a latência.

---

# 14. PRELOAD / PRÉ-CÁLCULO

Tudo que puder ser preparado antes do evento deve ser preparado.

Exemplos:

- wallets e regras em memória;
- denylist em memória;
- config de risco em memória;
- clientes RPC já conectados;
- conexões WebSocket persistentes;
- blockhash atualizado em background;
- contas/token metadata úteis em cache;
- rotas/pools conhecidas em cache quando seguro;
- estruturas de transação parcialmente preparadas quando aplicável;
- signer carregado com segurança no processo executor.

Nunca abrir conexão do zero a cada sinal se puder mantê-la aquecida.

---

# 15. DEDUPE E IDEMPOTÊNCIA

Um mesmo evento não pode gerar duas compras acidentalmente.

Chaves possíveis:

- signature;
- wallet + mint + signature;
- event id do provider.

Estado mínimo em memória:

- processed events;
- positions open;
- orders pending;
- exit pending.

Ao reiniciar, reconciliar com a blockchain antes de assumir que não existe posição.

---

# 16. RISCO

Mesmo sendo um scalper de segundos:

- nunca martingale;
- stake fixa ou limitada;
- limite por trade;
- limite de posições simultâneas;
- perda máxima de sessão;
- limite de perdas consecutivas;
- circuit breaker;
- kill switch;
- limite de slippage;
- limite de price impact;
- timeout de execução;
- impedir ordens duplicadas;
- reconciliação de posição.

Objetivo: velocidade sem comportamento suicida.

---

# 17. SEGURANÇA DA WALLET

Regras não negociáveis:

- wallet exclusiva do Pulse;
- capital limitado;
- nunca usar carteira principal/pessoal;
- private key nunca em GitHub;
- private key nunca em frontend;
- private key nunca em prompt;
- logs nunca exibem segredo;
- secrets apenas no ambiente seguro do executor;
- opção de retirar fundos excedentes;
- permissões mínimas;
- kill switch operacional.

---

# 18. SEPARAÇÃO TOTAL DO MOEDAVERDE QUANT

Não misturar:

- saldo;
- trades;
- regras;
- modelos;
- thresholds;
- P/L;
- histórico;
- dashboards sem namespace;
- tabelas sem identificação;
- risk session;
- comandos.

Usar namespace explícito como:

- `pulse_wallets`
- `pulse_events`
- `pulse_signals`
- `pulse_shadow_trades`
- `pulse_positions`
- `pulse_orders`
- `pulse_latency_metrics`
- `pulse_settings`

O Pulse pode compartilhar infraestrutura de autenticação, Supabase e UI, mas não lógica de trading do Quant.

---

# 19. MODELO DE DADOS INICIAL

## pulse_wallets

- id
- address
- alias
- category
- enabled
- stake_multiplier
- max_copy_latency_ms
- notes
- created_at
- updated_at

## pulse_events

- id
- provider
- signature
- wallet
- mint
- side
- sol_amount
- token_amount
- pool
- source_event_ts
- received_ts
- raw_metadata

## pulse_signals

- id
- event_id
- decision
- skip_reason
- latency_ms
- config_snapshot
- created_at

## pulse_shadow_trades

- id
- signal_id
- mint
- wallet
- entry_quote
- entry_simulated_price
- entry_ts
- exit_reason
- exit_simulated_price
- exit_ts
- gross_pnl
- fees
- slippage
- net_pnl
- max_favorable_excursion
- max_adverse_excursion

## pulse_latency_metrics

- event_id
- received_to_decision_ms
- decision_to_signed_ms
- signed_to_submit_ms
- submit_to_seen_ms
- total_ms

---

# 20. DASHBOARD PULSE

O dashboard deve mostrar de forma simples:

- status do listener;
- latência atual;
- provider;
- wallets A/B/C ativas;
- sinais recebidos;
- PASS / SKIP;
- trades shadow;
- P/L shadow líquido;
- win rate;
- média/mediana de tempo em posição;
- maior atraso de entrada;
- top wallets;
- posições;
- circuit breaker;
- erros.

Não encher o dashboard de indicadores irrelevantes.

---

# 21. CRITÉRIOS PARA SABER SE A TESE FUNCIONA

Não validar pelo preço do whale.

Validar por nosso cenário executável.

Perguntas:

- quantos sinais elegíveis?
- qual latência mediana e p95?
- quantos sinais ainda eram lucrativos depois da nossa chegada?
- qual P/L líquido após custos?
- qual drawdown?
- qual taxa de trades em que o impulso morreu antes da saída?
- quais wallets mantêm edge quando copiadas?
- quanto o resultado degrada com +50/+100/+250/+500 ms de atraso?

Precisamos de **distribuição de resultados**, não apenas casos bonitos.

---

# 22. TESTE DE SENSIBILIDADE À LATÊNCIA

Obrigatório.

Para cada trade shadow, sempre que possível simular múltiplos atrasos:

- +0 ms
- +50 ms
- +100 ms
- +250 ms
- +500 ms
- +1 s
- +2 s

Objetivo:

descobrir em que ponto o edge desaparece.

Isso define quanto vale investir em infraestrutura mais rápida.

---

# 23. ETAPAS DE CONSTRUÇÃO

## FASE 1 — Listener

- cadastrar poucas wallets;
- receber BUY/SELL em tempo real;
- dedupe;
- medir latência;
- persistir eventos.

## FASE 2 — Shadow Entry

- PASS/SKIP;
- quote realista;
- simular entrada no nosso tempo;
- registrar custos.

## FASE 3 — Exit Engine

- TP;
- trailing;
- time stop;
- hard stop;
- P/L líquido.

## FASE 4 — Benchmark de velocidade

- medir cada etapa;
- eliminar gargalos;
- comparar providers/regions;
- decidir necessidade de Rust/infra premium.

## FASE 5 — Validação

- acumular amostra;
- separar por wallet;
- testar sensibilidade à latência;
- provar ou rejeitar edge.

## FASE 6 — Execução assistida

Somente depois de validação e revisão de segurança.

**Não habilitar execução automática em dinheiro real como parte desta fase inicial.**

---

# 24. REGRAS PARA QUALQUER IA QUE CONTINUAR O PROJETO

Quando o usuário disser “Pulse”, “copy trade de big players”, “memecoin Solana” ou equivalente:

1. abrir este documento;
2. não confundir com MoedaVerde Quant;
3. verificar repo/DB/logs antes de dizer que algo existe ou funciona;
4. não inventar arquitetura pesada;
5. velocidade é requisito central;
6. não colocar IA pesada no hot path;
7. não tentar prever a moeda;
8. não transformar o sistema em análise técnica;
9. fazer mudanças pequenas e testáveis;
10. medir latência real;
11. não expor secrets;
12. não chamar shadow de trade real;
13. não chamar “enviado” de “confirmado”;
14. não misturar wallet/saldo/P&L com o Quant;
15. não remover controles de risco para ganhar velocidade.

---

# 25. DEFINIÇÃO DE SUCESSO TÉCNICO DA PRIMEIRA VERSÃO

A V1 está tecnicamente pronta quando:

- wallets monitoradas geram eventos confiáveis;
- eventos são deduplicados;
- latência é medida ponta a ponta;
- decisão PASS/SKIP roda em memória;
- shadow compra no preço que NÓS teríamos conseguido;
- Exit Engine funciona em segundos;
- taxas/slippage entram no cálculo;
- P/L líquido é persistido;
- dashboard mostra resultado;
- nenhum componente do Quant foi quebrado;
- execução automática real continua desligada.

---

# 26. FRASE-GUIA DO PROJETO

> **Não prever. Não hesitar. Detectar o fluxo certo, entrar rápido, proteger o lucro e sair rápido.**

Ou, operacionalmente:

> **BIG PLAYER BUY → COPY FAST → MOMENTUM → EXIT FAST.**

---

# 27. PRIMEIRA TAREFA AO RETOMAR

Quando este prompt for aberto em uma nova conversa, a primeira tarefa é:

1. verificar o estado atual do repositório;
2. confirmar que o Pulse continua separado do Quant;
3. criar/inspecionar a estrutura `pulse/`;
4. implementar primeiro o **listener + medidor de latência + shadow event log**;
5. só depois construir o motor de entrada/saída.

Não começar por dashboard bonito.
Não começar por machine learning.
Não começar por IA.
Não começar por dinheiro real.

**Começar por receber o evento certo, rápido, medir e provar.**
