# MoedaVerde Pulse — checkpoint Fase 1, ponto 5/5 — 13/10/2026

## Verificações de continuidade
- Repositório: `gabriellreiscantor/MoedaVerde`, `main`.
- Baseline antes desta rodada: `19da0af9246f5a893b5aa99223751dcca9335011`.
- Supabase: projeto `orobapuvftxknyxtouks`. Edge `pulse-independent-quote` v14 no início desta rodada.
- GitHub Actions: workflows Pulse SHADOW e Pulse Phase 1 passaram no commit `5d751e3dae1840925d517dbef928a2aba1ccad75`.
- Vercel: check GitHub status success no mesmo commit (confirma check de deploy, NÃO inspeção visual autenticada).
- Supabase `pulse-independent-quote`: v15 ACTIVE no commit `5d751e3d`, JWT obrigatório, arquivos deployed idênticos ao repo neste commit.

## Ponto 5/5 — o que foi implementado
1. Cotação Jupiter Swap V2 via `GET /swap/v2/order` sem taker continua EXCLUSIVAMENTE read-only.
2. Agora busca 3 cotas: SOL→token (BUY), token esperado→SOL (SELL), token mínimo segundo slippage do BUY→SOL (SELL de piso indicativo). Se faltar a 3ª rota, reporta ausência/erro; não inventa piso.
3. Leitura RPC on-chain do mint selecionado e de decimais SPL/Token-2022; Token-2022 exige revisão das extensões de taxa.
4. Leitura de rent-exemption legada (165 bytes) como **reserva condicional**, nunca desconto automático em P&L.
5. Ledger auditável: custos implícitos já refletidos na quote vs. cenários hipotéticos de rede e prioridade. Sem subtrair feeBps/DEX duas vezes.
6. Status `execution_readiness` falha fechado com blockers: quote expirada, mint desconhecida, sem 3ª cotação, sem transação adaptada ao pagador e taxas de inclusão desconhecidas.
7. Classificação distinta de falha upstream 401/403, 429, 400/404/422, 5xx, timeout. Medição da latência da chamada Jupiter para cada perna.
8. UI no Laboratório: card `Ponto 5/5 · Custos, slippage e condições de executabilidade` com resultados e ausências. **Nunca ROI/LIVE inventado**.
9. Regressões Node locais do projeto foram exercitadas pelo GitHub Actions; revalidar CI após o commit final.

## O que segue faltando ANTES de considerar 5/5 concluído
- Smoke test autenticado do v15+ com dados reais de mint e 3 rotas Jupiter, e auditabilidade p50/p95 em amostra suficiente;
- taxa real de prioridade/compute, tips, ATA existente da carteira e rent recuperável, Token-2022, taxas específicas da transação via montagem segura com taker — nenhum signer/private key agora;
- simulação apropriada para transação montada (sem broadcast), se legal/técnico e com carteira exclusiva futura;
- comprovante de execução/fill e custo real (NÃO requerido para afirmar pesquisa inicial, mas necessário para afirmar *execução demonstrada*);
- caminhos no-return e quote expirado, múltiplas mints, rej. 429, autenticação e quedas de RPC sob produção;
- validação visual completa no navegador autenticado. O estado publicado /CI não garante resposta de Jupiter a todos tokens.

## Situação de segurança e roadmap
- Produto Quant não alterado. LIVE continua BLOQUEADO.
- Nenhum envio de ordem, assinador ou token de acesso privado neste patch.
- 0/5 fases gerais concluídas; Fase 1 em 4/5 até validação de custo/executabilidade suficiente.
- Jupiter V2 é a rota principal; Pump.fun/PumpSwap permanece pesquisa suplementar.
- As 38 operações SHADOW históricas não são P&L financeiro realizado.
