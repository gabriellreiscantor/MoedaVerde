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
