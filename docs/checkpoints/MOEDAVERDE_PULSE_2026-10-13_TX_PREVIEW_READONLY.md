# MoedaVerde Pulse — Jupiter V2 transaction-cost preview / SHADOW ONLY — 2026-10-13

## Context
- First 4 of 5 executable-price research checks validated; point 5/5 (full costs/executability) still under validation.
- Existing quote-only Jupiter V2 without taker returns prices, but **no assembled transaction**. It cannot determine payer-specific compute, priority, rent or fill.
- Supabase Edge `pulse-independent-quote`, JWT enforced and RLS provenance from authenticated observed wallet buys, main branch.
- Official documentation: https://github.com/jup-ag/docs/blob/main/swap/order-and-execute.mdx
- Solana RPC simulateTransaction (read-only): https://solana.com/docs/rpc/http/simulatetransaction

## Addition
- New explicit Edge action `preview_jupiter_v2_transaction` (backend-only, no UI design change). Requires user-authenticated observed `wallet`, `mint`, `stake_sol`, separate `research_taker` public address, `research_only: true`.
- Public research taker **must not be** the monitored whale address, token mint or off-curve PDA. Possession/ownership of taker key and balance is NOT verified.
- GET Jupiter `/swap/v2/order` with taker, no payer; a transaction may not be built due to absent SOL/tokens.
- Reads assembled V0 transaction IN MEMORY ONLY. Never returns or logs base64 transaction, requestId, account addresses or private keys. No signature or execution/landing methods exist in this action.
- Read-only Solana `getFeeForMessage` and `simulateTransaction` (sigVerify:false, replaceRecentBlockhash:true) for the single BUY leg. Does not simulate selling tokens after a buy that never happened.
- Flags every response as nonexecutable/nonfillable. Simulation can fail with insufficient balance or expired quote; successful simulation is NOT real execution.
- Node regression tests include signed/broadcast guard and no leak of raw transaction.

## Remaining evidence
- Need explicitly user-chosen, public **research wallet** (NOT an observed whale wallet); no private key or funds requested. No need to use /execute. Real request with a funded research wallet can be made only with user's permission; no permission to trade follows.
- Need a valid assembled buy tx + recent Solana RPC fee and simulation, plus optional sell preflight only when account states permit, plus independent on-chain reconciliation. The quote-only result and network fee guesses cannot close 5/5.
- All five broader project phases remain sequentially open. Redesign postponed until those phases are completed.

## Frontend manual tester
- The existing Results → Ponto 5/5 section now contains ONE optional research-only input and button; no redesign or broader UI work.
- Uses user's existing Supabase authenticated session and RLS observed wallet BUY; taker comes from public input. It is never hardcoded into the repository.
- Handles success, insufficient balance / no assembly, simulation errors, RPC unavailable, without claiming fill/profit or 5/5 completion.
