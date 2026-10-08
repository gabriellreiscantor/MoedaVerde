# MoedaVerde Pulse

Subprojeto independente do MoedaVerde para **copy-flow scalping ultrarrápido de memecoins na Solana**.

> **Não confundir com o MoedaVerde Quant (+5m).**
>
> Pulse: big player compra → detectar → validar o mínimo → copiar rápido → acompanhar impulso → sair rápido.

Fonte de verdade do subprojeto:

- `/MOEDAVERDE_PULSE_SUPER_PROMPT.md`

Estado inicial:

- arquitetura definida;
- execução automática real desabilitada;
- primeira fase: listener + métricas de latência + shadow;
- hot path ainda não implementado.

Próxima tarefa técnica: implementar o listener de wallets e registrar latência ponta a ponta sem colocar Supabase/IA pesada no caminho crítico.
