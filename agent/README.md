# MoedaVerde

Aplicativo local do MoedaVerde para Windows. O Site/Supabase é o cérebro; o MoedaVerde no Windows é a ponte operacional com a Hezilex via Playwright/CDP.

## Aplicativo único

A partir da v0.2.0, o fluxo principal não depende dos arquivos BAT.

Abra somente:

```
MoedaVerde.exe
```

A interface reúne as quatro funções que antes estavam separadas:

1. **Abrir Hezilex** — encontra Brave, Chrome ou Edge; prioriza Brave; abre o perfil dedicado em `%LOCALAPPDATA%\\MoedaVerde\\BrowserProfile` com CDP na porta 9222.
2. **Vincular** — cria/preserva `install_id` e código de pareamento em `%APPDATA%\\MoedaVerde\\agent.json`, permite copiar ID/código e acompanha se a instalação já foi vinculada.
3. **Testar 8/8** — roda o diagnóstico completo, mostra o resultado na interface e permite copiar/salvar o diagnóstico.
4. **Iniciar Agent** — mantém o sync contínuo com Supabase e recebe comandos do cérebro.

O botão **INICIAR MOEDAVERDE** abre a Hezilex dedicada e inicia o Agent.

## Estado operacional confirmado

O Agent reconhece:

- conexão CDP com Brave/Chrome/Edge;
- Hezilex Traderoom;
- Conta DEMO;
- expiração de 5 minutos;
- saldo;
- ativo atual;
- Comprar;
- Vender;
- seletor de ativo;
- busca de ativo;
- calibração cloud;
- sync contínuo com Supabase.

## Segurança

- execução automática é limitada a Conta DEMO;
- antes de qualquer Comprar/Vender, Conta DEMO precisa estar confirmada;
- a expiração precisa estar confirmada em 5 minutos;
- conta real permanece bloqueada para automação;
- o código de pareamento fica localmente no PC;
- o servidor armazena apenas o hash do código;
- o aplicativo não recebe service_role nem chave administrativa do Supabase.

## Desenvolvimento

O modo CLI continua disponível apenas para manutenção:

```
python run_agent.py init
python run_agent.py doctor
python run_agent.py run
```

Entrada da interface:

```
python run_gui.py
```

Build Windows:

```
pyinstaller --noconfirm --clean --onefile --windowed --name MoedaVerde --paths agent --collect-all playwright agent/run_gui.py
```
