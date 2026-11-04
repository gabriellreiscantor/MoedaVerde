// Portuguese markdown report for one wallet's backtest matrix.
const STRATEGY_PT = { PULSE_RULES: "Regras do Pulse", MIRROR_LEADER: "Espelhar o líder" };
const fmt = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? "—" :
  v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (sol, solUsd) => {
  const v = solUsd ? sol * solUsd : sol, d = solUsd ? 2 : 4;
  const shown = Math.abs(v) < 10 ** -d / 2 ? 0 : v;
  return solUsd ? `US$ ${fmt(shown, d)}` : `${fmt(shown, d)} SOL`;
};
const short = w => `${w.slice(0, 4)}…${w.slice(-4)}`;

export function walletReport(matrix, { solUsd = null, stakeUsd = null, fetchStats = null, mainDelayMs = 1000 } = {}) {
  const stakeLabel = stakeUsd ? `US$ ${fmt(stakeUsd)} (${fmt(matrix.stake_sol, 4)} SOL)` : `${fmt(matrix.stake_sol, 4)} SOL`;
  const lines = [];
  lines.push(`## Carteira ${short(matrix.wallet)}`, "");
  lines.push(`\`${matrix.wallet}\` · ${stakeLabel} por operação · entrada ${mainDelayMs} ms depois do líder`, "");
  lines.push("| Período | Estratégia | Operações | Acerto | Resultado | Retorno sobre a entrada | Pior queda |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |");
  for (const r of matrix.rows.filter(x => x.delay_ms === mainDelayMs)) {
    lines.push(`| ${r.window_days} dias | ${STRATEGY_PT[r.strategy]} | ${r.priced}${r.unknown ? ` (+${r.unknown} sem preço)` : ""} | ` +
      `${r.win_rate_pct === null ? "—" : fmt(r.win_rate_pct, 1) + "%"} | ${money(r.net_sol, solUsd)} | ` +
      `${r.return_on_stake_pct === null ? "—" : fmt(r.return_on_stake_pct, 1) + "%"} | ${r.max_drawdown_sol > 0 ? "−" + money(r.max_drawdown_sol, solUsd) : money(0, solUsd)} |`);
  }
  const maxDays = Math.max(...matrix.rows.map(r => r.window_days));
  lines.push("", `**Quanto o atraso custa (${maxDays} dias, regras do Pulse):**`, "",
    "| Atraso | Operações | Acerto | Resultado |", "| ---: | ---: | ---: | ---: |");
  for (const r of matrix.rows.filter(x => x.window_days === maxDays && x.strategy === "PULSE_RULES"))
    lines.push(`| ${r.delay_ms} ms | ${r.priced} | ${r.win_rate_pct === null ? "—" : fmt(r.win_rate_pct, 1) + "%"} | ${money(r.net_sol, solUsd)} |`);
  const ref = matrix.rows.find(x => x.window_days === maxDays && x.strategy === "PULSE_RULES" && x.delay_ms === mainDelayMs);
  if (ref) {
    const skipped = Object.entries(ref.skipped).map(([k, v]) => `${k}: ${v}`).join(", ") || "nenhuma";
    const exits = Object.entries(ref.exit_reasons).map(([k, v]) => `${k}: ${v}`).join(", ") || "—";
    lines.push("", `Compras do líder no período: ${ref.leader_buys}. Saídas: ${exits}. Ignoradas: ${skipped}.`);
  }
  if (fetchStats) {
    const since = fetchStats.covered_since_ts ? new Date(fetchStats.covered_since_ts * 1000).toISOString().slice(0, 10) : null;
    lines.push("", `Dados: ${fetchStats.read ?? fetchStats.signatures} transações do líder lidas, ${fetchStats.leader_curve_trades} trades na curva; ` +
      `${fetchStats.buys_backtested} compras testadas` +
      (fetchStats.stopped_early || fetchStats.truncated || fetchStats.buys_capped
        ? ` (as mais recentes${since ? `, desde ${since}` : ""}; os períodos maiores cobrem só esse trecho)` : "") +
      (fetchStats.timed_out ? "; parte das compras ficou de fora por tempo" : "") + ".");
    const codes = Object.entries(fetchStats.rpc_error_codes ?? {});
    if (codes.length) lines.push("", `Falhas de leitura no provedor de dados até aqui (após novas tentativas): ` +
      codes.map(([c, n]) => `${c}: ${n}`).join(", ") + ".");
    for (const [c, m] of Object.entries(fetchStats.rpc_error_samples ?? {})) lines.push("", `Mensagem do provedor (${c}): ${m}`);
  }
  return lines.join("\n");
}

export function fullReport(sections, { solUsd = null, generatedAt = new Date() } = {}) {
  return ["# Backtest de cópia — MoedaVerde Pulse", "",
    `Gerado em ${generatedAt.toISOString()}${solUsd ? ` · SOL a US$ ${fmt(solUsd)} (preço atual, aplicado ao período todo)` : ""}.`, "",
    ...sections.flatMap(s => [s, ""]),
    "### Como ler", "",
    "- **Regras do Pulse:** stop −8%, alvo +12%, trailing (ativa em +6%, devolve 3 pontos), tempo 20 s abaixo de +2%, saída se o líder vende e estamos no lucro, máximo 120 s.",
    "- **Espelhar o líder:** vende quando ele vende, com o mesmo atraso.",
    "- Entrada e saída com atraso real, impacto da nossa própria compra, taxas do pump.fun do momento e custo de rede estimado.",
    "- Só moedas ainda na curva do pump.fun e cotadas em SOL; o que graduou durante a posição fica \"sem preço\" e não conta como ganho.",
    "- Simulação sobre o passado: não é lucro realizado nem garantia de resultado futuro."].join("\n");
}
