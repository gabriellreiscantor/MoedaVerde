# Pulse · correção de identidade Token-2022 na auditoria ATA · 2026-10-14

**Diagnóstico definitivo de divergência de constantes**: `v2-ata-rent-research.mjs` usava o identificador INCORRETO `TokenzQdBNbLqP5VEhdkAS6EPF8b6Vx8LAHK8jRqj`, enquanto `v2-mint-research.mjs` já usava o identificador OFICIAL `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`. Solana publica este último em https://www.solana-program.com/docs/token-2022 e https://solana.com/docs/payments/how-payments-work.

Isso é uma causa plausível e diretamente ligada à classificação `ATA_TOKEN_PROGRAM_NOT_IN_INSTRUCTION`, mas **não é possível confirmar que a segunda ATA específica é Token-2022 até refazer a simulação**. A patch elimina a duplicação, reexportando as identidades do módulo mint.

Evidência do usuário na versão anterior: 2 ATA calls, ALT resolvida, 1 ATA verificada/ausente, 1 não resolvida como `ATA_TOKEN_PROGRAM_NOT_IN_INSTRUCTION`, rent condicional (legacy) 1.488.440 lamports. Uma ATA não resolvida não pode ser tratada como zero custos. Se Token-2022 existir, o rent depende de extensões/tamanho; a auditoria **não inventa** tarifa com tamanho legado 165 bytes.

Sem troca real, sem assinatura ou ordem, backend SHADOW ONLY. `Fase 1 = 4/5` até inspeção final de ATA, cenário de venda e demais custos executáveis.
