# MoedaVerde Pulse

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
