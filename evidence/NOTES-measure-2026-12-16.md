# Warm measurement, 16 Dec 2026 (TargetedSponsor, N=10 per branch)

Complete run (use this one): `measure-2026-12-16T06-25-44-945Z.json` / `.md`.
- FairSlot (sponsored, warm): 10/10 complete cycles, 0 failures; customer PROS 0; median system fee 397,097,000,000,000 wei (0.000397 PROS); sponsor quota reserved (median) 1,297,810,000,000,000 wei (3.27x the real fee).
- Self-pay baseline (warm): 10/10 complete cycles, 0 failures; customer pays 356,158,000,000,000 wei (0.000356 PROS) per cycle with approve + bookSelf + cancelSelf.
- System cost for gasless is about 11.5% higher than self-pay in this warm run; the customer needs 0 PROS.

Earlier run kept for transparency, NOT a valid comparison: `measure-2026-12-16T04-09-31-142Z.json` / `.md`.
The self-pay wallet was funded once with 0.0015 PROS, which covered only 2 cycles (the node rejects a
transaction unless the balance covers gasLimit x maxFee), so 8 of 10 baseline cycles ended with
INSUFFICIENT_BALANCE or out-of-gas. This was a bug in the measurement tool (`warmSelfFundingWei` now funds
the warm wallet for all cycles), not a result about FairSlot. The sponsored half of that run was complete (10/10).

Scope and limits: one wallet reused across cycles (returning customer), not 10 independent users; one sponsor
(TargetedSponsor); testnet fee level baseFee 1 gwei, maxFee 2 gwei. Cold numbers (10 Dec, FaucetSponsor): see
`measure-2026-12-10T09-03-54-703Z.md`.
