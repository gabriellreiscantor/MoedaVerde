# Pulse · Carteira OKX Web3 Solana salva por usuário · 2026-10-14

- Adicionada `public.pulse_research_wallets` com isolamento RLS por `auth.uid()` e uma carteira padrão por usuário.
- O endereço público fornecido pelo usuário foi inserido diretamente no Supabase como **OKX Wallet Solana**, com `is_default=true`; não hardcoded no GitHub/front-end.
- Na aba **Resultados → Ponto 5/5** o seletor consulta a lista via sessão Supabase, seleciona o padrão e preenche o campo de pesquisa. Pode-se colar manualmente outro endereço.
- A tabela NÃO é `pulse_wallets` (monitoramento de big players), NÃO autentica posse da carteira e NÃO habilita execução.
- Jupiter V2 permanece em `SHADOW_ONLY`, sem assinatura, autorização de transação ou broadcast.
