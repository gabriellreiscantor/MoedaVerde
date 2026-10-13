# MoedaVerde Pulse — Checkpoint técnico 2026-10-13

## Inventário verificado no início desta continuidade
- GitHub main: `d5e464078a432ab719bd811bc2c5c73e2918b2b6` antes da mudança.
- Supabase: `orobapuvftxknyxtouks`, ACTIVE_HEALTHY.
- Edge `pulse-independent-quote`: v13 ACTIVE, `verify_jwt=true` antes da mudança.
- CI na revisão de partida: Pulse SHADOW tests e Pulse Phase 1 SUCCESS.
- Vercel status do commit de partida: SUCCESS. A revisão visual autenticada não foi reproduzida.
- Banco: 38 posições SHADOW CLOSED, 35 EXIT_V1_EXP e 3 EXIT_V2_EXP; 1 wallet; P&L modelado parcial +0,048674856020314427833500 SOL.
- Auto-discovery: 11/28, todas 11 verificadas, `enabled=true`.

## Roadmap e distinções
- Fases gerais: 0/5 integralmente encerradas.
- Fase atual: 1/5 PREÇO EXECUTÁVEL; 4/5 subpontos de pesquisa validados até este checkpoint.
- Subponto 5/5 (custo integral e executabilidade) continua **EM ANDAMENTO**, não aprovado.
- LIVE: BLOQUEADO; nenhum fill ou lucro financeiro real demonstrado.

## Alteração incremental
- Adicionado `v2-cost-research.mjs` (pure helper) à resposta de quote-only Jupiter V2.
- Campo `cost_study`: separa preços/efeitos já refletidos na quote de despesas extras **hipotéticas** ou **desconhecidas**.
- Cenários ilustrativos de taxa de rede: 5.000 lamports por assinatura Solana, 1 assinatura por perna assumida, mais cenários de prioridade; valores não são fee wallet-específica confirmada.
- Custos desconhecidos: prioridade real, tip, ATA/rent, Token-2022, falhas, MEV, slippage final e confirmação de fill.
- Sem alteração de hot path de decisão, Auth/RLS, quote URL, configurações de Jupiter, swaps ou execuções.
- Testes regressivos novos para valores, ausência de duplicação conceitual de taxa, fail-closed e proibição de LIVE.

## Próximas evidências exigidas
1. CI do novo commit e Edge deploy: confirmar separadamente.
2. Quote Jupiter V2 autenticada real com campo `cost_study` verificado e trilha de tempos.
3. Decimais on-chain, overhead de transações sem construir ordem LIVE, buy-minimum/sell novo, e matriz de 401/429/timeout.
4. UI de custos com status verificáveis; amostragem prospectiva de várias wallets e integração de Entry/Exit SHADOW.
5. Subponto 5/5 permanece parcial até demonstrar cobertura suficiente; nenhuma ordem real autorizada.
