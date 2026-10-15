# Pulse — reserva da rota confirmada em runtime — 2026-10-15

## Evidência nova

Consulta pontual de logs de função da janela 04:00 UTC até a checagem após a mensagem do usuário confirmou uma coleta em **2026-10-15 04:07:10.927 UTC**, equivalente a **00:07:10 de Cuiabá**. A imagem anexada estava inacessível; a verificação foi feita pelos logs reais, sem atribuir conteúdo à imagem.

LAB_V7, publicado na Edge v39 e implementado no commit `1e14d92452ebae2e1f7d70c5ff0e93d2ea85b09f`:

- `ATOMIC_ROUNDTRIP_SIMULATED_WITHOUT_RPC_ERROR`, sem etapa bloqueada.
- Auditoria passou de parcial para **`ATOMIC_COST_SCOPE_ESTIMATED`**.
- **7 chamadas ATA, 4 ATAs únicos, 4/4 dimensões e rents específicos verificados**, zero instruções pendentes, zero contas inválidas, zero pagadores não confirmados.
- Snapshots ATA/mints/época verificados. Dimensões dos quatro mints: **165, 170, 165 e 179 bytes**.
- O quarto mint foi dimensionado pelo próprio programa Token-2022: **179 bytes**, slot **457098440**. Motivo local anterior agora confirmado: `TOKEN2022_UNSUPPORTED_MINT_EXTENSION_26` (Pausable). Os 179 bytes pertencem a esse mint e à consulta que inclui ImmutableOwner; não são uma regra geral para todo mint Pausable.
- Rent RPC consultado e confirmado para **165, 170 e 179 bytes**. Getter `TOKEN2022_SIZE_PROBE_VERIFIED`; zero ATAs com dimensão/rent desconhecido.
- Contas após a simulação: `SIMULATION_ACCOUNTS_OBSERVED`.

## Valores e seu escopo

| Componente | Lamports | SOL | Interpretação |
|---|---:|---:|---|
| Reserva condicional de ATAs únicos ausentes | 6050280 | 0.00605028 | Reserva calculada para essa mensagem; não taxa paga |
| Pico condicional somente de rent | 6050280 | 0.00605028 | Não inclui stake nem todos os débitos |
| Rent financiado e não devolvido na sequência modelada | 4561840 | 0.00456184 | Retenção condicional, não perda realizada |
| Taxa RPC da mensagem conjunta | 5550 | 0.00000555 | Rede/prioridade estimadas, sem envio |
| Taxa RPC da mensagem SELL Metis isolada | 5550 | 0.00000555 | Estimativa da própria mensagem isolada; não somar como segunda taxa paga pelo teste conjunto |

A mensagem isolada mantém `ISOLATED_SELL_FEE_ESTIMATED_EXECUTION_BLOCKED`. Essa medição não comprova custo integral de SELL /order, inventário persistido ou venda concluída. A compra dentro da simulação conjunta não deposita tokens na carteira.

## Estado da pendência

**A falha de reserva ausente foi resolvida e confirmada em runtime sobre a rota selecionada.** Não solicitar outra execução do mesmo teste para comprovar novamente esse resultado.

Preço Executável permanece **4/5**, com avanço dentro do quinto ponto. `ATOMIC_COST_SCOPE_ESTIMATED` tem escopo de ATAs top-level e mints declarados da rota; não equivale a `costsComplete=true`. Reconciliação integral de criação/funding/refund apenas via CPI e os limites da saída /order continuam registrados. Não elevar isso a execução, fill ou lucro real; não exigir operação financeira para fabricar inventário.

A próxima análise deve partir desta evidência, sem voltar ao diagnóstico de rent desconhecido, nem confundir reserva recuperável com taxa irrecuperável.
