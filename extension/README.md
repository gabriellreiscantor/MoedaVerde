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

A inteligência, configurações e histórico ficam na central MoedaVerde/Supabase.
