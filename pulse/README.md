# MoedaVerde Pulse

Subprojeto independente do MoedaVerde para **copy-flow scalping ultrarrápido de memecoins na Solana**.

> **Não confundir com o MoedaVerde Quant (+5m).**
>
> Pulse: big player compra → detectar → validar o mínimo → copiar rápido → acompanhar impulso → sair rápido.

Fonte de verdade:

- `/MOEDAVERDE_PULSE_SUPER_PROMPT.md`

## Estado atual — Phase 1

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
- execução **SHADOW ONLY**. Nenhuma ordem real é criada.

Ainda NÃO implementado:

- quote/entrada shadow com preço executável;
- Exit Engine;
- assinatura/envio de transações;
- dinheiro real.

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

## Provider inicial

A Phase 1 usa PumpPortal porque a API oficial deles expõe `subscribeAccountTrade` e permite monitorar várias contas na mesma conexão. O provider está isolado para podermos trocar depois por outra fonte de menor latência sem reescrever o Decision Engine.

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

O dashboard mostra status de feed por recência de eventos, sinais PASS/SKIP, wallets monitoradas, auditoria do stream e métricas reais de latência. Ele é cold path e nunca participa da decisão do listener.

O dashboard Quant recebeu um seletor `QUANT | PULSE` para alternar entre os dois ambientes sem misturar estado operacional.
