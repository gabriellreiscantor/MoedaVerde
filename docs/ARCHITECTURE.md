# Arquitetura MoedaVerde

```text
Twelve Data ─────────────> MoedaVerde Web (cérebro)
                              | Champion/Challengers
                              | risco / ranking / +5m
                              v
                           Supabase
                    Auth / Postgres / Edge
                              | comandos DEMO
                              v
                       Chrome Bridge ─────> Hezilex DEMO
```

## Princípios

1. **Site é a central**: sessão, banca, meta, risco, oportunidades, modelos, diário e configurações.
2. **Supabase é a memória**: persistência de previsões, outcomes, trades DEMO e status.
3. **Extensão é ponte/executor**: lê a página, calibra controles, informa mercados disponíveis, executa DEMO e envia telemetria.
4. **Motor central roda no site**: Twelve Data + modelos + ranking + decisão para +5 minutos.
5. **Mercado disponível primeiro**: a Hezilex define o universo negociável; feed externo valida preço/frescor.
6. **Sem promessa de acerto**: probabilidades são estimativas calibradas contra histórico.

## Pareamento

A extensão gera `install_id` + `bridge_token`. O servidor guarda somente SHA-256 do token. O usuário autenticado apresenta ambos uma vez para reivindicar a instalação.


## Configuração multi-plataforma na nuvem

O MoedaVerde não trata seletores DOM como configuração descartável da extensão. Cada plataforma possui um `platform_key` e pode ter calibrações versionadas por página/perfil em `mv_platform_calibrations`.

Exemplos:

- `hezilex / traderoom / default`
- `m5 / traderoom / default` (planejada; domínio e adaptação serão definidos quando a integração começar)

A extensão mantém somente um cache local para continuar operando durante falhas de rede. A fonte persistente é o Supabase. Uma recalibração incrementa a revisão na nuvem e outras instalações pareadas recebem a versão mais recente.

Dados operacionais que pertencem à nuvem: configurações, calibrações, registros de plataforma, snapshots, previsões, outcomes, operações DEMO, status, comandos e métricas de modelos. Credenciais sensíveis não devem ser gravadas em tabelas públicas em texto puro.
