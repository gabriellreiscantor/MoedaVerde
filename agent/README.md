# MoedaVerde Agent

MVP do cliente local do MoedaVerde para Windows. Ele substitui o papel operacional da extensão Chrome.

Arquitetura:

~~~
Site / Supabase (cérebro)
        ↓ comandos + estado
MoedaVerde Agent
        ↓ Playwright / CDP
Hezilex (DEMO)
~~~

## O que já faz

- gera ID + código de pareamento local;
- usa o mesmo bridge cloud do MoedaVerde;
- sincroniza estado a cada poucos segundos;
- conecta a um Chrome separado pelo Chrome DevTools Protocol;
- encontra a Traderoom Hezilex;
- lê conta DEMO, expiração 5 min, saldo e ativo;
- verifica Comprar / Vender / seletor / busca;
- descobre ativos configurados;
- troca ativo;
- recebe comandos do cérebro;
- executa somente DEMO;
- envia diagnóstico/telemetria para o Supabase.

## Instalação no Windows

Requer Python 3.11+.

~~~
cd agent
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
~~~

Depois rode start_chrome_debug.bat e faça login na Hezilex nessa janela.

Criar identidade:

~~~
python run_agent.py init
~~~

Cole o ID e o código no site em Conexão.

Diagnóstico:

~~~
python run_agent.py doctor
~~~

Rodar:

~~~
python run_agent.py run
~~~

## Segurança

- execução automática limitada a conta DEMO;
- se DEMO não for reconhecida, a ordem é bloqueada;
- se a expiração não for reconhecida como 5 minutos, a ordem é bloqueada;
- o Agent nunca recebe chave administrativa do Supabase;
- o token de pareamento fica no PC;
- no servidor é armazenado apenas o hash.

## Próximas etapas

1. app de bandeja do Windows;
2. instalador EXE;
3. screenshots de erro para diagnóstico cloud;
4. adapter M5;
5. fallback visual/mouse para plataformas sem DOM ou API confiável;
6. health-check do Agent no site.
