# MoedaVerde Pulse — Jupiter V2 fee breakdown (2026-10-14)

### Last verified runtime evidence
- User's read-only Metis buy preview for 0.01 SOL showed an **RPC message fee estimate** of 5,182 lamports and 116,326 simulated CUs.
- A separate indicative sell quote returned 0.009727198 SOL, and a quote for hypothetical minimum-buy output returned 0.009629957 SOL.
- Supabase logs at 2026-10-14T01:01:42.878Z confirmed unsigned-transaction preview and partial hypothetical exit; broadcast=false. No signatures or fills.
- No real execution P/L can be inferred.

### This change
- Inspects compiled v0 transaction instructions **in memory only**, reading Compute Budget SetComputeUnitLimit (tag 2) and SetComputeUnitPrice (tag 3).
- Calculates priority fee via ceil(limit * microLamportsPerCU / 1_000_000); compares base signature hypothesis + priority against getFeeForMessage.
- The Solana docs say priority fees depend on **requested** CU limit, not simulated CUs consumed: https://solana.com/pt/docs/core/fees/fee-structure
- Detects direct Associated Token Account program calls without claiming that the account was created or rent charged. CPIs, token-extension account size, reclaimable rent, inclusion and tips require further audit.
- Does not disclose private data, transaction bytes, addresses, or request IDs. No signing/broadcast or order execution.
- Same Results → Point 5/5 test button now displays breakdown, if Jupiter can assemble a new research transaction and RPC responds.

### Gate
**Phase 1 remains 4/5, not 5/5.** A safe research-only fee breakdown and negative indicative roundtrip do not prove complete costs/executability of a sale. Complete 5/5 only when evidence proves the cost ledger and conditional exit viability with a documented interpretation of any remaining unobservable live execution fields. Never claim full live-fill validation from a quote-only sell.

## Manual verification from Pulse v22 (user report)
- Jupiter Metis, 0.010000000 SOL research-only BUY; unsigned transaction, 8 compiled instructions, 1 required signature, 1 address lookup table, 644-byte message.
- RPC fee estimate **5285 lamports** = **5000 base + 285 calculated priority**, **FEE_RECONCILED**. Compute units requested **145086**, simulated consumption **116326** (~80.18%). Two top-level ATA program calls observed; existence and rent remained unverified in v22.
- The same test reports indicative current SELL **0.009727198 SOL** and minimum-buy-volume SELL **0.009629957 SOL**. 0.01 SOL stake minus quoted exit = -0.000272802 SOL before external costs. After 5285-lamport buy message estimate = -0.000278087 SOL. After an **unobserved** 5000-lamport sell base-fee hypothesis = -0.000283087 SOL, **not executed P/L**.
- No actual BUY or SELL, no signatures, no broadcast. At most confirms compilation, fee estimate, simulation and indicative reverse quote.
- The next research change audits preflight existence of derived ATA addresses with RPC and conditionally estimates **recoverable legacy SPL account rent**; Token-2022 rent remains unknown unless the actual account size is proved. It is not double-counted as nonrecoverable fee.
- No upgrade to 5/5 until full gate coverage and conditional exit viability are validated; no redesign.

## Manual validation of v23 / ALT resolver bug and repair
- On user's next SHADOW_ONLY BUY simulation, Jupiter Metis: 8 instructions; 1 required signer; 1 ALT; message 644 bytes; `getFeeForMessage=5999 lamports`, computed base=5000 + priority=999; 145086 CU requested and 116326 simulated; no RPC error, no broadcast.
- 2 top-level ATA create program calls were identified, **0 ATA addresses resolved / 2 unresolved**. The old screen's "0 existing / 0 missing" is NOT evidence of zero accounts: it checked no resolved ATA address at all.
- Review identified a concrete fault in v23: `rpcCall("getAddressLookupTable", ...)` sent a web3.js convenience-client method as if it were a Solana JSON-RPC method. The native Solana RPC methods include `getMultipleAccounts` for retrieving address lookup table account states. Official reference: https://solana.com/docs/rpc/http and https://solana.com/docs/rpc/http/getmultipleaccounts.
- Fix: fetch ALT accounts using `getMultipleAccounts` with base64; validate owner is Address Lookup Table program, bounded serialized length, parse with `AddressLookupTableAccount.deserialize` (web3.js 1.98.4), expand all writable lookup indices then all readonly indices, validate ATA PDA derivation and lookup existence via `getMultipleAccounts`; conditional rent remains refundable reserve, never double-counted as fee.
- Diagnostic classifications `lookup_resolution_status` and `unresolved_reason_counts` disclose only standardized codes/counts, no wallets, mints, ALT addresses, private metadata or transaction bytes.
- UI now reports **NÃO CONSULTADAS** instead of 0 when zero ATA destinations are verified and there are unresolved instructions.
- All read-only; follow the same authenticated RLS provenance. This patch is an engineering correction, **not** a 5/5 signoff. No live fill or sell transaction is proved.

## v25 investigation — unresolved second ATA
- The user validated v24 with one ALT resolved, one verified missing legacy SPL ATA, and one unresolved ATA with `ATA_TOKEN_PROGRAM_UNEXPECTED`. No basis exists to assume the latter is a second absent ATA.
- The parser now classifies the unresolved instruction without exposing any address or bytes: `ATA_TOKEN_PROGRAM_AT_NONSTANDARD_INDEX` if a recognized token program is found in a different account position, `ATA_TOKEN_PROGRAM_NOT_IN_INSTRUCTION` if neither known token program appears in the instruction, or `ATA_TOKEN_PROGRAM_UNEXPECTED` for ambiguous layouts.
- This instrumentation does **not** reassign account indices and does not invent a rent cost. A future observed classification will determine if a conservative supported layout can be safely parsed.
- The 5/5 gate remains BLOCKED by unresolved ATA details, unsigned-only entry, quote-only exit, priority/tip/MEV and lack of real fill. Still SHADOW_ONLY.
