# MoedaVerde

Central privada de pesquisa e automação DEMO para mercados de curto prazo.

## Arquitetura

- `web/` — dashboard web, login, saldo, metas, oportunidades, aprendizado, diário e configurações.
- `agent/` — cliente local Windows recomendado: conecta ao Chrome via CDP/Playwright, executa health-check e ações somente DEMO sem depender da extensão.
- `extension/` — ponte Chrome legada/alternativa para a Traderoom Hezilex em conta DEMO.
- `supabase/` — documentação do backend Supabase já provisionado.
- `docs/` — arquitetura e operação.

## Estado atual

O backend Supabase já possui autenticação, RLS, memória do laboratório, status da ponte local, comandos DEMO e Edge Function `mv-extension-bridge`. O Agent reutiliza o mesmo protocolo de pareamento e comandos.

O **site** usa a Twelve Data como feed de mercado, roda o motor central (Champion/Challengers), registra snapshots/previsões/resultados no Supabase e envia ordens DEMO pelo bridge. O Agent local é o caminho recomendado para identificar a Hezilex, testar controles, trocar ativo e executar cliques DEMO; a extensão continua disponível como alternativa. As configurações centrais são salvas no Supabase e sincronizadas de volta para a extensão pareada.

## Segurança

- Nunca coloque GitHub PAT, `service_role` ou `sb_secret_*` neste repositório.
- O frontend usa apenas a chave **publishable** do Supabase, apropriada para código público.
- A ponte Chrome guarda um token de pareamento local; no servidor é salvo apenas o hash.
- A execução automatizada desta build é limitada a **DEMO**.

## Motor central

A chave Twelve Data fica somente no navegador do site (`localStorage`) e não é enviada ao Supabase. O motor central escaneia apenas os ativos que a extensão reporta como disponíveis na Hezilex; se essa informação ainda não existir, usa a lista configurada como fallback.

O site respeita a cota gratuita padrão (até 8 créditos/minuto e 800/dia), usa rotação de ativos, gera previsões para +5 minutos, registra os Challengers em sombra e envia `PREPARE_DEMO_TRADE` apenas quando o Champion passa os filtros de probabilidade/margem e o risco diário permite.

## Rodando o site

O `web/` é uma SPA estática sem etapa de build. Sirva a pasta por HTTP, por exemplo:

```bash
python -m http.server 8080 -d web
```

Abra `http://localhost:8080`.

## Instalando a extensão

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação**.
4. Escolha a pasta `extension/`.
5. Abra a Traderoom Hezilex, configure a Twelve Data e calibre a página.
6. Copie o **ID da instalação** e o **código de pareamento** mostrados na extensão.
7. No MoedaVerde, entre em **Conexão > Vincular extensão**.

## Nota

O MoedaVerde é um sistema de pesquisa/execução DEMO. Probabilidades, scores e resultados históricos não garantem retornos futuros.
