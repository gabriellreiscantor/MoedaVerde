# MoedaVerde Bridge v0.5.0

A extensão é a ponte entre a central MoedaVerde e a Traderoom da Hezilex.

Ela calibra os elementos da página, identifica a conta DEMO, confirma expiração de 5 minutos, informa os ativos disponíveis, reporta saldo/status e recebe comandos da central.

A build é **DEMO-only**: antes de qualquer clique de compra/venda, a extensão exige conta DEMO confirmada e expiração de 5 minutos.

## Instalação

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação**.
4. Selecione esta pasta `extension/`.
5. Abra a Traderoom da Hezilex.
6. Calibre os 8 elementos pelo popup.
7. Copie o ID da instalação e o código de pareamento.
8. No MoedaVerde Web, abra **Conexão** e vincule a extensão.

A inteligência, configurações, histórico e calibrações de cada plataforma ficam na central MoedaVerde/Supabase.

## Migração da extensão antiga

Se esta versão substituir os arquivos da Hezilex AI Lab v0.4.x na **mesma extensão carregada no Chrome**, ela reaproveita automaticamente o `installId` e `config.selectors` já existentes. Depois do pareamento, esses seletores são enviados ao Supabase como uma calibração versionada da plataforma `hezilex` / página `traderoom`.

Depois disso, novas instalações pareadas podem baixar a calibração da nuvem, sem refazer os oito cliques, salvo quando a interface da plataforma mudar.
