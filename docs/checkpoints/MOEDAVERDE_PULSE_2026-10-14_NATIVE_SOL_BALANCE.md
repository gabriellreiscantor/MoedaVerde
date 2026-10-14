# Pulse — SOL nativo separado do inventário SELL — 2026-10-14

## 1. Verificar

O usuário informou possuir SOL na OKX. Base viva revalidada: main `698bad9cb5a1cd928ebc320518ee8cb284c9b3bf`, tree `01cd72f7ea06f2f1ef364120061144752486dfec`; `pulse-independent-quote` v31 ACTIVE, verify_jwt=true, 17 arquivos. CI Phase 1/SHADOW e Vercel success no SHA base. Conteúdo dos 17 arquivos da Edge igual aos blobs GitHub. Não existe AGENTS.md na árvore consultada.

O endereço público padrão foi obtido da carteira de pesquisa salva por usuário: **OKX Wallet Solana**, rede solana. Não houve acesso a chaves ou credenciais da carteira.

Novas leituras públicas, Solana mainnet, commitment confirmed:

| Leitura | Evidência do snapshot |
|---|---|
| getBalance | **48.658.708 lamports = 0,048658708 SOL**, slot 456764288 |
| getTokenAccountsByOwner SPL tradicional | 1 conta, saldo de token zero, slot 456764288 |
| getTokenAccountsByOwner Token-2022 | 0 contas, slot 456764289 |
| Seleção atual autorizada de eventos SELL | 200 eventos recentes, até 64 pares elegíveis, 14 mints diferentes |
| Inventário de token elegível | 0 |

**Diagnóstico corrigido:** há SOL nativo observado; não foi encontrado saldo positivo de tokens SPL/Token-2022. O bloqueio vinha do preflight interno do Pulse, antes de solicitar uma ordem Jupiter. A frase “sem inventário de token” não significa “carteira sem SOL”. SOL nativo não aparece como saldo de token SPL em getTokenAccountsByOwner. Não é válido somar o SOL à quantidade de uma memecoin para produzir um SELL financiado.

Essas evidências vêm de leituras RPC reais e replay local sanitizado. Não são uma invocação autenticada da Edge; logs consultados não forneceram evidência nova de execução do diagnóstico v31 nesta entrega. O saldo é uma fotografia, não garantia de saldo futuro, autoridade de assinatura ou cobertura integral de taxas/rent.

## 2. Implementar

- Inventário V2 adiciona getBalance, independentemente das duas famílias de contas de token; os três RPCs são read-only, limitados e sem Jupiter/assinatura/broadcast.
- Parser mantém saldo indisponível, malformado, negativo, impreciso ou stale como desconhecido. Strings decimais de SOL são produzidas por aritmética inteira, sem arredondamento do saldo atômico.
- O saldo nativo não gera candidatos SELL nem completa os custos da saída. Falha no RPC nativo não apaga evidência de token, e falha na leitura de tokens não é convertida em inventário vazio por haver SOL.
- Diagnóstico mostra separadamente SOL nativo, slot, inventário de tokens e bloqueio específico. A exibição utiliza textContent e não revela endereços. Sem redesign.
- Logger divulga apenas status/prova do saldo, sem endereço ou montante. JWT, consulta por usuário e RLS preservados.

## 3. Testar e publicar

84 testes locais Jupiter V2 aprovados, incluindo 5 novos cenários de saldo nativo e regressões BUY/ATA/SELL. Os 10 testes de descoberta foram novamente aprovados após fortalecer a asserção de ausência de RPC para entrada inválida. node --check aprovou dashboard.js.

Replay dos snapshots reais pelo seletor atualizado confirmou simultaneamente `NATIVE_SOL_BALANCE_OBSERVED` e `SELL_BLOCKED_NO_POSITIVE_TOKEN_INVENTORY`, com zero candidatos. A função de renderização da UI foi exercitada localmente com esse relatório e com saldo nativo indisponível: mostra respectivamente 0,048658708 SOL e NÃO VERIFICADO. Isso não é prova de renderização autenticada em produção.

Este checkpoint integra o commit da correção. SHA novo, versão Edge e CI/Vercel devem ser reportados somente depois da verificação. Nenhum teste BUY foi repetido e nenhuma ordem Jupiter foi solicitada nesta entrega.

## 4. Registrar e reportar

Fase 1 permanece **4/5 subpontos**, com **5/5 custos integrais + SELL/executabilidade em andamento**; projeto principal 0/5 fases fechadas. Os quatro subpontos anteriores continuam validados.

Mensagem SELL própria, taxa específica, rent/transfer fees e simulação continuam pendentes porque nenhum inventário positivo de token foi observado. A presença de SOL resolve a dúvida sobre o saldo nativo, mas não substitui o ativo de entrada do SELL memecoin→SOL. Não solicitar depósito, compra forçada, chave privada ou repetição da prévia BUY.

Próxima evidência: execução autenticada do diagnóstico separado em Resultados; quando existir inventário de token elegível, o fluxo publicado reconsulta esse inventário antes de preparar uma mensagem sem assinatura. `approvedForTrading=false`, `trade_executed=false`, `fillVerified=false`; SHADOW ONLY.

Fontes oficiais: https://solana.com/docs/rpc/http/getbalance ; https://solana.com/docs/rpc/http/gettokenaccountsbyowner ; https://supabase.com/docs/guides/functions/auth-headers .
