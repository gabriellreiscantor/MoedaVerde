# Pulse · v27 ATA rent validated + payer classification research · 2026-10-14

## Concrete end-to-end research result reported by user
- Jupiter Metis BUY unsigned SHADOW-only: 2 direct ATA calls, **2/2 PDA destinations validated**, 0 unresolved; ALT resolved.
- RPC snapshot found **0 existing / 2 missing token accounts**: one legacy SPL, one Token-2022.
- Legacy conditional reserve `1,488,440 lamports`; Token-2022 ATA size `170 bytes`, conditional reserve `1,513,840 lamports`; all read from available RPC research at the test moment.
- `TOTAL DE RESERVA CONDICIONAL = 3,002,280 lamports = 0.003002280 SOL`; coverage `ALL_VERIFIED_MISSING_ATAS`, status `ATA_PRESTATE_AND_CONDITIONAL_RENT_OBSERVED`. Sum reconciles exactly.
- For a 0.01 SOL hypothetical input, the total reserve is 30.0228% of the input, **but it is potentially refundable locked account balance**, not 30% swap loss, **and the source/payer was not yet attributed in v27**.
- RPC observations don't prove account creation, rent payment, owned tokens or a real fill. Token-2022 extensions and runtime state are specific to the quoted mint/time; recheck before any future real trade.

## Next change: research-payer attribution (still unsigned only)
- Parse each confirmed ATA creation instruction's **first account meta**, which is the payer, using the already expanded v0 message keys.
- Classify only whether the payer is the exact public research taker, another required signer, or another account whose authorization is unverified. Do **not** emit payer or token addresses.
- Attribute the **conditional reserve** only to ATA destinations missing in the RPC snapshot, keeping research wallet and other payer categories distinct.
- Fail closed on missing/unknown rent or payer. Distinguish required working capital from realized fees.
- The payer assignment from an unsigned transaction is not evidence that anyone has signed, paid rent or agreed to sponsor the ATA.
- Leave Phase 1 at **4/5**: sell remains quote-only, no owned inventory, live SELL message/simulation, inclusion, tips, failed tx fees or realized slippage. No execution authorization.


## Manual validation of v28 payer classification (user-observed)
- Both top-level ATA destinations verified, ALT resolved, no unresolved ATA instructions. RPC prestate: two absent token accounts, zero existing.
- Conditional legacy SPL rent = **1,488,440 lamports**; conditional Token-2022 rent = **1,513,840 lamports** for a verified **170-byte** account; total conditional potentially recoverable reserve = **3,002,280 lamports (0.003002280 SOL)**. Attribution classification: \`ATA_PAYER_CONDITIONAL_REQUIREMENT_CLASSIFIED\`.
- **Both ATA creation instructions identify the public research wallet as payer** in the unsigned message. Other required signers as ATA payers = **0**; unverified payer accounts = **0**. Research taker potential reserve = **3,002,280 lamports**. The output does NOT prove a real account creation, debit, funding, future rent refund, or whose wallet controlled the unsigned key.
- This establishes **conditional buy-side ATA payer attribution and rent estimates** for the specific quote and RPC snapshot, not guaranteed future execution or permanent trading loss.
- No further user reruns of the same BUY / ATA manual preview should be requested for this finding. The next research work must target **SELL-side executability**, independently and without assuming the wallet holds hypothetical tokens. A taker-free Jupiter V2 exit quote is not a sell transaction and cannot prove an executable exit.
- **Gate remains Phase 1 = 4/5**, SHADOW ONLY, no signature, no sending, no live fill, no approval for trading. A future 5/5 signoff requires explicit, defensible scope and evidence; do not relabel quote-only exits as executed or executable.
