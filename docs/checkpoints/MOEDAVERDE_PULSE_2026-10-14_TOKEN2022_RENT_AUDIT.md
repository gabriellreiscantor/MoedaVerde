# Pulse · Token-2022 ATA rent by mint TLV · 2026-10-14

## Evidence from user's authenticated SHADOW-only test (v26)
- `AUDITORIA ATA`: **2 calls, 2 verified, 0 unresolved**, Address Lookup Table resolved.
- Both ATAs were absent in the RPC snapshot: **1 legacy SPL** and **1 Token-2022**.
- The legacy ATA conditional storage reserve was measured as **1,488,440 lamports = 0.001488440 SOL** for 165 bytes at that RPC moment. This is potentially recoverable account balance, **NOT a trading loss**; creation, payer, and actual debiting have not been proved.
- Token-2022 mint-specific ATA space/rent remained unknown, so do NOT sum/assume a full cost.
- Prior preview had unsigned Jupiter V2 BUY Metis, RPC-simulated with no error, and only a hypothetical SELL quote. No live trades, no fills.

## This change
- Read-only fetch of the **actual Token-2022 mint's raw base64 account bytes**, checking owner is the canonical Token-2022 program. Bounded TLV decoder handles only known supported mint extensions, rejects malformed/unknown/new types.
- ATA sizing includes Token-2022's automatic ImmutableOwner (170-byte no-other-extension baseline); mint TransferFeeConfig adds TransferFeeAmount bytes, NonTransferable/TransferHook/ConfidentialTransferMint add corresponding account extension space. These are *space calculations*, NOT estimates of rent prices.
- Query `getMinimumBalanceForRentExemption(size)` from RPC for a verified length, matched by verified missing ATA index and mint. Do not use legacy 165-byte value for Token-2022, never use a static price, do not double-count the reserve as swap fee.
- Display partial or complete **conditional** ATA reserve, with flags `ALL_VERIFIED_MISSING_ATAS` or `INCOMPLETE_ATA_RENT_EVIDENCE`. No claims about actual ATA creation, owner of rent financing, or token transfers.
- Source: https://solana.com/docs/tokens/basics/create-token-account and https://app.unpkg.com/%40solana/spl-token%400.4.13/files/src/extensions/extensionType.ts
- The sizing decoder is intentionally fail-closed for unhandled Token-2022 mint extensions. RPC snapshots of mint and ATA may differ in slot; verify/requote again at a future trade, if ever authorized outside research.

**Gate: Phase 1 remains 4/5.** Completing ATA rent input cost alone cannot validate SELL transaction fees, real buy/sell fills, priority at exit, MEV, failed tx fees or realized slippage. No actual transactions permitted; no redesign.
