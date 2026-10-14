# Pulse — reservas e configuração de taxas da mensagem conjunta — 2026-10-14

## Verificar

Continuação autorizada pelo usuário após duas simulações reais bem-sucedidas do LAB_V4 às 18:18:45 e 18:18:55 de Cuiabá: 47 contas, 1198 bytes, taxas conjuntas estimadas de 5958 e 6021 lamports. Esse funcionamento permanece comprovado no escopo Metis /build, sem assinatura/envio. Não pedir nova execução para obter a mesma prova.

Estado reverificado antes de editar: main `56e213c1537f3f7633363b10862c2a5823d705b2` (checkpoint documental; código da busca compacta em `61f79c39058964cdbb5b5cc36d5bc9e73c6334c9`), Edge v36 ACTIVE, JWT=true, 19 arquivos.

Próximo custo observável escolhido: reservas/contas e taxas de transferência dos mints da **mensagem conjunta efetivamente selecionada**. Não importar a reserva 3002280 lamports da compra antiga para uma nova rota.

## Implementar — LAB_V5 / ATOMIC_COST_RESEARCH_V1

- Novo módulo `v2-atomic-cost-research.mjs`, reutilizando `summarizeAtaAccountState`, `auditAtaPayerResearch` e o dimensionamento Token-2022 existente.
- O compilador passa internamente as instruções reais com metas, os dois builds selecionados e derivadores de chave pública/PDA. Esses dados internos, mapas, endereços e mensagens não são devolvidos ou logados. O relatório continua agregado.
- Reconhecimento de ATA Create/Idempotent, derivação PDA com holder/token program/mint e System Program correto, pagador signatário de pesquisa, até 16 chamadas/destinos. Duplicatas idempotentes são identificadas sem duplicar a reserva por endereço. Chaves WSOL são aceitas como mints/contas; não usar o guard de memecoin (que exclui WSOL) para todas as chaves públicas.
- Leitura RPC de contas e mints em base64, `confirmed` e `minContextSlot` da simulação final. Aceita snapshot até 20 slots posterior; desconhecido/incomparável não vira zero. Contas existentes devem coincidir em owner do programa, mint, holder, estado e lamports. Mint deve estar inicializado, ter layout válido e owner do token program.
- Rent obtido pelo RPC para o tamanho específico do token account: 165 legacy; Token-2022 com ImmutableOwner e extensões requeridas, sem copiar o tamanho do mint ou preço antigo. Até oito tamanhos distintos; no máximo 11 RPCs adicionais de custo, normalmente menos, em dois grupos paralelos limitados pelo timeout existente de 5 segundos por RPC.
- Separação de reserva condicional dos ATAs únicos ausentes, financiamento bruto de rent em múltiplas criações, pico **só de rent** e rent financiado pela mensagem que não volta ao usuário na sequência. CloseAccount/recreate pode exigir rent novamente e aproveitar devoluções. Reservas de contas já existentes não são tratadas como novas despesas; devolução de rent preexistente não é crédito novo criado por esta mensagem. Isso é uma estimativa condicional de instruções top-level, não prova de pico total de caixa ou de reembolso real.
- A simulação final solicita poststate dos ATAs verificados. Retorno tem identidade/layout conferidos e só comprova contas presentes/ausentes **dentro da VM**, sem persistência ou recibo de refund.
- Inspeção de todos os mints declarados nos dois routePlans e ATAs, até 16. Metadata incompleta mantém coverage incompleta. Legacy ou TLV completo sem TransferFeeConfig prova apenas ausência dessa configuração nos mints verificados. Não torna hooks/extensões desconhecidas seguros.
- TransferFeeConfig Token-2022 validado com layout 108 bytes. Seleção older/newer pela época RPC e epoch de ativação; bps 0–10000, cap u64 preservado como string. Config presente sem epoch confiável não vira zero. Config verificada não prova montante total debitado na rota; **nenhuma taxa é subtraída novamente da quote**.
- Auditoria opcional é executada **depois** dos gates originais de simulação/frescor/fee reconciliada. Falha de RPC de custo não apaga uma simulação já comprovada. Snapshots de custo não são afirmados como o mesmo bank da VM nem usados para P&L por diferença de saldos.
- UI mostra status, reservas, ciclo condicional, configuração de transfer fee e poststate. Logger inclui somente status/valores/contagens numéricos e enums seguros; sem chaves, URLs privadas, bytes, payloads ou exceções.

## Testar

130 testes Jupiter V2 aprovados com Node/TAP/concurrency=1 e dashboard.js validado. 14 novos casos: PDA WSOL/deduplicação; reservas vs gross/peak/returns; contas preexistentes; mudança de época com u64 exato; configuração vs débitos de rota; época ausente; RPC/staleness; identidade/pagador; PDA não resolvido; cobertura incompleta; TLV inválido/duplicado; poststate inválido/ausente; integração com mensagem SDK selecionada e requests finais de contas; falha de custo preservando fee/simulação.

SDK real `@solana/web3.js` 1.98.4; provider/RPC nos novos testes são fixtures. Fontes primárias verificadas: documentação Solana simulateTransaction/getEpochInfo, código oficial token-2022 `interface/src/extension/transfer_fee/mod.rs` e `clients/js-legacy/src/extensions/transferFee/state.ts`. Nenhuma dependência nova, alteração de schema/auth/RLS ou operação de assinatura/envio.

## Publicar e interpretar

Publicar main e Edge com 20 fontes completas, mantendo JWT=true; verificar igualdade de arquivos, CI, Vercel e JS servido. A coleta ocorre no fluxo automático existente ao abrir Resultados com sessão e BUY A/B habilitado. Uma atualização da interface carrega **dados adicionais de custo**, não repete a auditoria BUY antiga ou exige ordem real.

**Runtime do novo custo ainda precisa ser observado após a publicação.** Não afirmar que foi cobrado rent, que há zero taxas de transferência ou que a reserva antiga é a da rota atual antes de receber esse resultado. Os dois sucessos v36 continuam válidos, mas não contêm a nova auditoria.

Escopo permanece parcial: criação/funding/refund somente via CPI não integralmente reconciliados; configuração de transfer fee não é débito total da rota; não há taxa de SELL separado /order, inventário persistido, fill ou lucro. `costsComplete=false`, `approvedForTrading=false`, `standalone_sell_verified=false`, gate OPEN. Fase 1 continua **4/5**; **0/5 fases principais fechadas**. Não redefinir o gate para chamar essa entrega de execução real.
