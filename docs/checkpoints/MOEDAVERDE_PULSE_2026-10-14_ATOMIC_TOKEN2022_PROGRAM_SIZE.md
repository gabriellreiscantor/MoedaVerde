# Pulse — tamanho de ATA pelo programa Token-2022 — 2026-10-14

## Verificar

Continuação do quinto ponto de Preço Executável, **4/5**, após o usuário fornecer o resultado atualizado. Base viva: main `52aa9a2e6e8b18193668a99ae8d6b3df7b6e7919`, Edge v38 ACTIVE, JWT=true, 20 fontes. O arquivo de imagem informado não estava acessível; o texto integral fornecido e os logs reais foram suficientes para diagnosticar, sem exigir reenvio.

Logs LAB_V6 confirmados às **23:37:12.569 UTC e 23:37:57.695 UTC** (19:37:12 e 19:37:57 de Cuiabá). Duas novas simulações conjuntas sem erro RPC: 41 contas, 1120 bytes, 15 instruções, quatro ALTs verificados. Taxas conjuntas estimadas de 8122 e 8391 lamports. Mensagens SELL isoladas compiladas e suas próprias taxas estimadas em 8122 e 8391 lamports; simulação isolada falhou na instrução 5, código Custom 6025. O inventário inicial zero permanece comprovado, sem persistência. Não interpretar o código isolado como prova única de uma causa específica; o bloqueio de inventário vem da leitura independente de saldo.

Taxas iguais entre as duas mensagens nesta amostra são compatíveis com o mesmo limite CU e preço CU; não foram copiadas entre relatórios. O teste que usa preços diferentes produz taxas diferentes. A taxa SELL continua limitada a rede/prioridade de uma mensagem Metis concreta, sem cobertura de /order ou custo integral da venda.

O diagnóstico novo isolou a reserva ausente: **7 chamadas ATA, 4 ATAs únicos, nenhuma instrução pendente, nenhuma conta/pagador inválido; snapshots ATA, mint e época verificados; rent de 165 e 170 bytes confirmado. Entretanto, o quarto mint da rota estava `TOKEN2022_ACCOUNT_SIZE_UNKNOWN`**. Portanto confirmar dois tamanhos não era confirmar o tamanho de todos os destinos. O tipo exato da extensão desse mint não estava registrado; não atribuir a falha especificamente a Pausable ou a outro tag sem essa evidência.

No resultado fornecido pelo usuário, a consulta própria de inventário SPL + Token-2022 observou uma conta e zero saldos positivos, entre 12 tokens pesquisados; o SELL /order permanece corretamente bloqueado. O histórico atual avaliou quatro candidatos, dois com taxa medida (30000–105001 lamports) e nenhum com redução de token comprovada nessa amostra. Não transformar taxas históricas ou amostras anteriores de outras carteiras em saída da carteira de pesquisa.

## Implementar — LAB_V7 / ATOMIC_COST_RESEARCH_V3

- Quando um mint Token-2022 validado e necessário para um ATA não tem dimensão reconhecida pela tabela local, consultar o **próprio programa Token-2022** usando `GetAccountDataSize`, incluindo `ImmutableOwner`, como faz o Associated Token Account Program.
- Adapter SDK fixo: uma única instrução, programa Token-2022, mint readonly/não signatário, dados `[21,7,0]`, payer público já validado e todas as assinaturas zero. Não cria ATA, não transfere, não faz swap e não aceita instruções arbitrárias do cliente.
- A consulta usa apenas `simulateTransaction`, `sigVerify=false`, `replaceRecentBlockhash=true`, `confirmed` e `minContextSlot` pelo menos igual ao snapshot do mint. Verifica sucesso da VM, slot comparável até 20 após a simulação conjunta, `returnData.programId` exato, base64 canônico de oito bytes, u64 little-endian entre 170 e 2000. Retorno malformado/desconhecido/incomparável continua sem valor; não usar 170 como fallback genérico.
- Até **quatro getters** por coleta, somente para dimensões não reconhecidas de destinos reais, sem novo GET Jupiter. Limite excedido permanece explicitamente desconhecido. A consulta de rent posterior usa a dimensão retornada pelo programa. Máximo teórico: três leituras iniciais de custo, quatro getters e oito tamanhos de rent, todos com limites/timeout existentes.
- Preservar o motivo sanitizado da falha de dimensionamento local e a fonte/slot/status da consulta ao programa. UI agora mostra ATAs com rent específico sobre o total; deixa de sugerir que a lista `165,170` equivale a cobertura de todos os ATAs.
- Provar dimensão não prova transferibilidade, hooks seguros, débito pago, reembolso, fill ou lucro. A avaliação de restrições adicionais continua aberta. Nenhuma mudança no gate de inventário de SELL /order, autenticação, RLS, dependências ou rotas compactas.

## Testar

**149 testes Jupiter V2 aprovados**, Node TAP/concurrency=1, e `node --check pulse/dashboard.js` aprovado. Novas regressões cobrem getter readonly com SDK real, dimensão não reconhecida localmente, reprodução de quatro mints/sete ATAs, dimensionamento parcial apesar de rent 165/170 disponível, programa/encoding/tamanho/slot inválidos, adapter ausente/inseguro, integração do getter no laboratório e limite de quatro consultas.

Teste RPC real adicional: uma única simulação desse getter no mainnet público, sobre um candidato Token-2022 distinto previamente validado, com payer público de pesquisa. Resultado sem erro, returnData do programa correto, **170 bytes**, **1523 CU**, slot **457025748**, assinaturas zero e nenhum envio. Isso valida a construção/retorno do getter no programa implantado; **não é o quarto mint da rota das 19:37 nem uma nova reserva integral daquela mensagem**. Os arquivos locais com request/response público não são incluídos no repositório.

Fontes primárias conferidas: `solana-program/token-2022/interface/src/instruction.rs`, `program/src/processor.rs`, `interface/src/extension/mod.rs`, documentação Rust `get_account_data_size` e Solana `simulateTransaction`. O código oficial confirma opcode 21, ImmutableOwner tag 7, mint readonly e retorno do comprimento em little-endian.

## Publicar e interpretar

Código publicado em main no commit `1e14d92452ebae2e1f7d70c5ff0e93d2ea85b09f`. Edge **v39 ACTIVE**, publicada às **23:46:49.296 UTC** (19:46:49 de Cuiabá), JWT=true, 20 fontes integralmente iguais ao payload conferido. GitHub Actions `Pulse Phase 1` e `Pulse SHADOW tests` concluídos com sucesso nesse SHA; Vercel success. JS público HTTP 200, **174647 bytes**, idêntico ao validado, SHA-256 `edac4d81b75ea72032be47dc292ad337e8011c59a5eca3cfa2f3b51685598657`; chamada anônima HTTP 401.

Consulta pontual dos logs após a publicação não retornou nova coleta do laboratório. Isso não prova ausência de interação do usuário. Atualizar Resultados carrega a nova coleta automaticamente na sessão do usuário; não repetir o antigo teste de BUY.

O mecanismo de consulta foi validado no RPC real, mas a primeira coleta protegida LAB_V7 sobre uma rota selecionada ainda precisa ser observada. Não afirmar reserva numérica completa antes desse retorno. Mesmo com a reserva calculada, criação/funding/refund somente via CPI, custos /order, fill e execução futura mantêm seus escopos próprios. `costsComplete=false`, `standalone_sell_verified=false`, `approvedForTrading=false`, `signed=false`, `broadcast=false`; Preço Executável **4/5**.
