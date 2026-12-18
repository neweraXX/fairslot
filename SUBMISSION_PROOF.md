# FairSlot: submission proof (Pharos "Build Gasless", Track 3)

FairSlot is a booking-deposit app where the customer needs **0 PROS**: the customer signs EIP-712 messages with their own wallet, a browser session key sends a native type `0x53` sponsored transaction, and the sponsor pays the network fee. Deposits are pulled with ERC-2612 permit and refunds always return to the customer's wallet.

Everything below is taken from files in this repository; each number has a source. Nothing here needs a private key to re-check.

## 1. Links and addresses

| What | Value |
|---|---|
| Public demo (static web) | https://neweraxx.github.io/fairslot/ (no wallet needed: "Try instantly" creates a test wallet; Judge view at `#/judge`) |
| Relay (activation, signed offers, voucher signing) | https://fairslot-relay.onrender.com (`/healthz`, `/offers`, `/voucher`) |
| Repository | https://github.com/neweraXX/fairslot |
| Chain | Pharos Atlantic testnet, chain ID 688689 |
| FairSlotBook | `0x19f36BcE7eD1837922262F54fcb704EE8aCb826c` (source verified on pharosscan) |
| FairSlotToken (demo stablecoin, permit + one-time claim) | `0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f` |
| Sponsor 1 used by the app (default) | FairSlotVoucherSponsor `0x8971c1e3fe62b68c54928eff8f89d81b37f462e3`: our own sponsor policy contract (section 5b). Used first when its vault is funded; the app falls back to the shared sponsor otherwise |
| Sponsor 2 used by the app (fallback) | TargetedSponsor `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` (Book and Token allowlisted, checked on-chain at block 34393777) |
| Not used | An earlier sponsor that read Book state inside `willPay` (`0xd1b8d027…e2fd`) was built before we read the Atlantic `willPay` rules; it breaks them (external call) and is kept only as an offline experiment |
| Boundary sponsor (A/B/C accounts) | ChallengeSponsor `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` |

No private keys are in the repository (`npm run cli -- check-secrets` scans the tree and the git history).

## 2. Starting snapshot (cohort accounts, before any boundary run)

From `sdk/test/fixtures/challenge-01-isolation.json` (`quotaStart`):

| Account | Address | Challenge quota at start |
|---|---|---|
| A | `0x690925c8944A3602a8fA2aba30850D1f69b15170` | 0.02 PROS (20000000000000000 wei) |
| B | `0x2BcD81E5D8aA82565d0D075F0843Fc4632754024` | 0.01 PROS (10000000000000000 wei) |
| C | `0x5C9F44ec391F3e9Ae187C6e1bc58584F10E4dD4d` | 0 |

## 3. Boundary cases with on-chain receipts

All hashes below are type `0x53` unless noted and can be re-read with the `verify` command (section 7); the two ordinary type `0x2` rows cannot, because `verify` checks sponsored transactions only.

**Boundary 1: identity and call isolation (ChallengeSponsor).** Source: `sdk/test/fixtures/challenge-01-isolation.json`.

| Case | Tx | Block | Receipt | Quota before to after |
|---|---|---|---|---|
| C (quota 0) tries to spend A's budget through `payerData` | `0xbb5faf8dbc0dcad2739114688316cf0dc419cb5e21f2ff496fe0c3a4f32d1640` | 34293973 | status 0 (rejected, preview `InsufficientBudget`) | C: 0 to 0 |
| A calls with `value != 0` | `0x2e01069f087da2a01e49ac867954bef20ee614f574cd5e3a50c8d11f01fdbb7b` | 34293979 | status 0 (preview `NonZeroValue`) | A: 0.02 to 0.02 PROS |
| **B control (the required successful B transaction)** | `0x257a477984d207e369d2c75cab0ac60217a45242d5b33cfddd867f4be6270deb` | 34293985 | status 1, sponsor log `CHALLENGE_QUOTA_RESERVED` | B: 0.01 to 0.00946523 PROS |

**Boundary 2: fee and quota attribution (ChallengeSponsor).** Source: `sdk/test/fixtures/challenge-02-ledger-forensics.json`.

| Case | Tx | Block | Receipt | Quota effect |
|---|---|---|---|---|
| A, approved by the sponsor, then the app call reverts | `0x406e6c1a00e4ea8e2759f3e9221fd9d90cab3f7ec0811323a59097cc5d1208df` | 34293994 | status 0 | A: 0.02 to 0.0185 PROS (quota reservation was taken although the call reverted) |
| A calls `willPay` directly (not a sponsored transaction), type `0x2` | `0xa0232aba04778d2080d977ea6f8af37809f9326de71680510c1f7a9c64723b3c` | 34293999 | status 1 | A: unchanged 0.0185 |
| B quota after A's steps | n/a (quota reading) | 34293995 to 34293999 | n/a | B stays 0.00946523 (`bQuotaAfterA` in the fixture): A's activity did not change B |
| B control again | `0x257a477984d2…0deb` (same as above) | 34293985 | status 1 | B 0.01 to 0.00946523 |

**Boundary 3: FairSlot's own contracts under TargetedSponsor** (live run 15 Dec 2026, `evidence/boundary-2026-12-15T12-43-47-657Z.json`):

| Case | Tx | Block | Result |
|---|---|---|---|
| Fresh customer account activated (1 wei) | `0xf0312b455ada62614e054eb0d3b70d3676fad1167e570521a7b1fd62dcc9f4fe` | 34704172 | status 1 |
| Demo token claim (sponsored) | `0xae0e7ba16e21792907b252bc993b7d647491da35b28116d94d71a68f4144532b` | 34704176 | status 1, payer = TargetedSponsor |
| Approved app revert: the sponsor approves, the app call reverts | `0x9cac356912ac129de36c835851dcc929da59e5e61cce54c7b6d7876c68337c79` | 34704180 | status 0, classified `APPROVED_APP_REVERT`; customer sUSD 50 to 50, customer PROS 0 to 0 |
| Sender that was never activated | not broadcast (preflight decision `BLOCK`, reason `SenderAccountNotActivated`) | n/a | input, decision and reasons are stored in the evidence file |

## 4. Fee attribution: reservation versus what was actually paid

- A sponsored transaction reserves `gasLimit x maxFeePerGas` of the sponsor's budget up front. The reserved amount is **not** the fee paid. In the warm measurement below the median reservation was 0.00130 PROS against a median real fee of 0.000397 PROS (about 3.3x).
- The tx field `payer` only names the **designated** sponsor. It does not prove who paid.
- The public Atlantic RPC has no trace (`debug_traceTransaction` and `trace_transaction` are not available), so internal value flows cannot be proven. `sdk/classify.ts` therefore reports three confidence levels for fee attribution: `SPONSOR_RESERVED` (the sponsor's own quota reading dropped by exactly the reservation), `INFERRED_FROM_BALANCE` (whole-block balance of the sender changed, sender nonce advanced by one, no other transaction in the block targets the sender; labelled as an inference), and `UNKNOWN`. The level states confidence, not who paid.
- Who paid is decided by numbers: for a reverted `0x53` transaction with a payer, if the sender (session key K) was debited exactly `gasUsed x effectiveGasPrice` it is `SPONSOR_DECLINED`; if the sender delta is 0 it is `APPROVED_APP_REVERT`; anything else is `UNKNOWN`.
- The customer's promise ("0 PROS") rests on the customer wallet O, not on K: O's PROS balance at block N-1 and N, and O's transaction count, are read from the chain (section 5).

## 5. End-to-end from the public web app

Source: `evidence/e2e-web-2026-12-16.md` (public site, demo wallet O `0x26816C04cA8c632a6D449306dc7D991615402DEB`).

| Step | Tx | Block | Result |
|---|---|---|---|
| Book (5 sUSD held) | `0x3dd079190ede914ce141ef87745e5028a72955e5465ec3bb516d201d5d0c3485` | 34753366 | status 1, payer TargetedSponsor, event `Booked` matched |
| Cancel and refund | `0x78512cd6cc6adb7578b4fe2de1b09febb0588a06e3e62f49b8247e405c8c4a85` | 34753413 | status 1, `CustomerCancelled` verified |

Re-read independently after the run: O native balance 0 PROS and O transaction count 0. O sUSD went 50 to 45 to 50.

## 5b. Our own sponsor policy contract: FairSlotVoucherSponsor (live, 18 Dec 2026)

Atlantic's `willPay` must be deterministic: no external calls, no `block.number`, `block.timestamp` or `blockhash`, writes limited to per-sender counters and 64 shared quota buckets, decline with `return false`. So the contract does not read Book. Instead the relay checks the booking business rules off-chain (it simulates the Book call and estimates gas), and signs an EIP-712 voucher that binds `sender, txNonce, gasLimit, maxFeePerGas, to, keccak256(data), epoch`. `willPay` only verifies that signature, checks the allowlisted target and selector, the per-sender transaction and budget caps, the gas cap and the fee cap, and writes `used[sender]`, `spent[sender]` and `bucketSpent[uint160(sender) % 64]` (64 shared quota buckets, as the Atlantic rules allow). Two senders in the same bucket share its cap. The voucher is passed in `payerData`, which is inside the sender's signed digest, so it cannot be swapped after signing. Source: `contracts/FairSlotVoucherSponsor.sol`, design: the sponsor's tests under `test/` (107 Foundry tests including state-diff, `warp/roll` and opcode-scan compliance tests).

Funding: the Registry's water level is `1000 x 20,000,000 x P` gas-price units; with the network base fee at 1 gwei we must use P = 1 gwei, so 20 PROS stay locked and cannot be spent. Our vault holds 20.501 PROS (fund tx `0x8293b3f0fcfddd22271a259882c27e3b999ec1b05d8f8598559d5d7537315a2b`, `setVaultMaxGasPrice(1 gwei)` tx `0x7ed969db2ee060bdb6457746701b6138e33372dbc61cbe9966671a5e113f3578`), which leaves 0.501 PROS for real fees. Measured nominal fee of this sponsor on the public site: one booking 0.000384519 PROS, one booking plus one cancel 0.000523817 PROS (the median 0.000397 PROS cycle in section 6 belongs to TargetedSponsor, not to this sponsor). By 18 Dec after all tests the vault held 20.4999 PROS.

**S2 live smoke test** (`scripts/s2-voucher-smoke.mjs`, evidence `evidence/s2-*-2026-12-18.json`), a fresh key K each time:

| Case | Tx | Result |
|---|---|---|
| Valid voucher, app call reverts | `0xd2562a43227b99caacffad48c99368a116f642c7de4f1504059832ba7b12fabf` | type `0x53`, status 0, gasUsed 126786; sponsor charged 0.000126786 PROS, K balance 1 wei before and after, `used[K]` 0 to 1 |
| Wrong voucher signer, K funded with 0.0004 PROS (the clean case) | `0x1fff95e6d9d587e2f75ebc85b9f0bbcb1ca5858e494c32aa1c2c5d2401a1475e` | `willPay` false, type `0x53` status 0, gasUsed 42789; K balance 0.0004 to 0.000357211 PROS, a delta of exactly 42,789 x 1 gwei = gasUsed x effective gas price, so by the rule in section 4 this is `SPONSOR_DECLINED`; sponsor vault and `used[K]` unchanged (`evidence/s2-reject-funded-2026-12-18.json`) |
| Wrong voucher signer, K holding only 1 wei (an earlier, weaker observation) | `0x5c0c4e9624a6c4e3b98a96fc495a4dde3ad8a419ce4e26c29cd1c421baee23fb` | `willPay` false, status 0, gasUsed 300000 (= gasLimit); K lost its whole 1 wei and the vault did not change. This run alone does not prove the fee rule: K could not pay the nominal fee (300000 x 1 gwei), so the chain took everything K had. We keep it as a separate observation |
| `eth_call willPay` (no tx) | n/a (`evidence/s2-check-2026-12-18.json`) | valid voucher true; wrong signer false; empty `payerData` false |

**From the public web app, with a new customer wallet** (`evidence/receipts-voucher-2026-12-18.json`; the relay returned `/voucher` 200 and the payer field is the voucher sponsor):

| Step | Tx | Block | Result |
|---|---|---|---|
| Book (5 sUSD held) | `0xa1481f0e0189c5c38b2f4a65150cdb018e36fdad15f20c4c61e2f1dbc2795a2c` | 34909129 | status 1, payer `0x8971c1e3…`, gasUsed 384519, UI "Network fee you paid: 0 PROS" |
| Cancel and refund | `0x80ee4929dc41771d0cd7aa5471cd1f29e79c997c01d180805c45c23bcf6c1605` | 34909163 | status 1, payer `0x8971c1e3…`, gasUsed 139298, refund 5 sUSD |

Rating through the voucher sponsor has **not** been run live (the web uses the same code path as for book and cancel, but we have no receipt for it). Rating through the shared sponsor is in `evidence/e2e-rate-2026-12-17.md` (not in section 5, which only has book and cancel).

## 6. Measurements (same contracts, same deposit, self-pay baseline)

| Run | Customer PROS per cycle | System fee, median per cycle | Source |
|---|---|---|---|
| Cold, FaucetSponsor, N=10 each (10 Dec) | 0 (self-pay baseline: 0.000486) | 0.000612 (self-pay: 0.000507), **+21%** | `evidence/measure-2026-12-10T09-03-54-703Z.md` |
| Warm, TargetedSponsor, N=10 each, 0 failures (16 Dec) | 0 (self-pay baseline: 0.000356) | 0.000397 (self-pay: 0.000356), **+11.5%** | `evidence/measure-2026-12-16T06-25-44-945Z.md`, notes in `evidence/NOTES-measure-2026-12-16.md` |

Gasless costs the **system** more in total; the benefit is that the customer needs no PROS. The warm run reuses one customer wallet (a returning customer, not 10 independent users). The first warm run (`measure-2026-12-16T04-09-31-142Z`) is kept: its self-pay wallet was underfunded because of a bug in the measurement tool (since fixed), so only its sponsored half is valid.

How to read the numbers: "Customer PROS" is the change in the customer's (owner O) own PROS balance, read from the chain. The raw measurement table's "Customer tx" column counts transactions the session key K sent on the customer's behalf (the owner only signs typed data), so it is not O's transaction count; O's transaction count is shown only in the web E2E evidence. In the Judge view, VALID means the receipt re-read from the chain matches the recorded fields (block, status, sender, payer, type, function selector); it does not by itself prove sponsor quota accounting or isolation, which section 4 explains and which RPC without trace cannot show.

## 7. Reproduce

Everything runs in Docker; nothing is installed on the host.

```sh
git clone https://github.com/neweraXX/fairslot && cd fairslot
docker run --rm -v "$PWD":/work -w /work node:22-bookworm npm ci
docker run --rm -v "$PWD":/work -w /work node:22-bookworm npm run build
docker run --rm --network none -v "$PWD":/work -w /work node:22-bookworm npm test
docker run --rm -v "$PWD":/work -w /work -e RPC_URL=https://atlantic.dplabs-internal.com \
  node:22-bookworm npm run cli -- verify --evidence evidence/receipts-2026-12-17.json
docker run --rm -v "$PWD":/work -w /work -e RPC_URL=https://atlantic.dplabs-internal.com \
  node:22-bookworm npm run cli -- verify --evidence evidence/receipts-voucher-2026-12-18.json
```

Expected: `# pass` for every test, `Checked 9 evidence records; 0 failed.` for the first file and `Checked 7 evidence records; 0 failed.` for the voucher-sponsor file (section 5b) (`evidence/receipts-2026-12-17.json` holds the raw transaction and receipt of every type `0x53` transaction cited here; see `evidence/receipts-2026-12-17.md`. The older `sdk/test/fixtures/atlantic-0x53-txs.json` holds seven earlier smoke-test records and also passes.) The Foundry suite (see the count printed by `forge.sh test`) runs with `docker run --rm --network none -v "$PWD":/work -w /work node:22-bookworm bash ./forge.sh test`. The boundary and measurement commands (`boundary`, `measure`) need an RPC and a funded test key and are documented in the README.

Re-run the sponsor smoke test (S2). This needs the sponsor owner key (`PRIVATE_KEY_DEPLOYER`, which also funds each fresh K) and the voucher signer key (`VOUCHER_SIGNER_KEY`), so only the project team can repeat it; everyone else checks the recorded transactions with the `verify` commands above. After `npm run build` (it creates `out/` and `dist/`):

```sh
# check: read-only eth_call (needs only VOUCHER_SIGNER_KEY). Expect validVoucherIsTrue true, wrongSigner and noPayerData 0x00..00
docker run --rm -v "$PWD":/work -w /work -e VOUCHER_SIGNER_KEY node:22-bookworm node scripts/s2-voucher-smoke.mjs check evidence/s2-check.json
# accept: valid voucher; expect sponsor vault down by gasUsed x 1 gwei, K balance unchanged, used[K] 0 to 1
docker run --rm -v "$PWD":/work -w /work -e PRIVATE_KEY_DEPLOYER -e VOUCHER_SIGNER_KEY node:22-bookworm node scripts/s2-voucher-smoke.mjs accept evidence/s2-accept.json
# reject: wrong signer; with REJECT_FUND_WEI=400000000000000 expect kBalanceDeltaWei = expectedFeeWei and an unchanged vault
docker run --rm -v "$PWD":/work -w /work -e PRIVATE_KEY_DEPLOYER -e VOUCHER_SIGNER_KEY -e REJECT_FUND_WEI=400000000000000 node:22-bookworm node scripts/s2-voucher-smoke.mjs reject evidence/s2-reject.json
```

The sponsor needs at least 20.0 PROS locked plus a little for fees (see section 5b) for `accept` to run. The boundary cases A/B/C of section 3 use the organizers' ChallengeSponsor and their cohort keys; their raw records are in `sdk/test/fixtures/` and are checked by `npm test`, and the sponsored transactions are re-read by `verify`.

## 8. Known limits (stated plainly)

- The app ships its own sponsor policy contract (FairSlotVoucherSponsor, section 5b) and uses it first. When its vault is empty, below the Registry water level, being withdrawn, or the relay's `/voucher` is unavailable, the app falls back to the shared TargetedSponsor, which has no per-sender quota, so abuse limits there live in the app and the relay (daily budget, rate limits).
- Trust in the voucher sponsor: the relay holds the voucher signing key (separate from the relay's wallet key). If that key leaked, an attacker could sign vouchers for any key K up to the per-sender caps and the vault balance; the vault only holds 0.501 PROS above the locked 20 PROS, and the owner can rotate the signer with `setVoucherSigner`.
- The 20 PROS Registry water level is locked, not spent (it can be withdrawn with `requestVaultWithdrawal`). Only the 0.501 PROS above it pays fees.
- The relay keeps its activation records in memory (free hosting, no database). After a restart it re-learns a returning key when that key signs a new activation challenge and is already active on chain.
- The measurements in section 6 were taken before the voucher sponsor existed; they used FaucetSponsor and TargetedSponsor.
- Shared quota buckets: `willPay` also writes `bucketSpent[uint160(sender) % 64]`, so two keys in the same bucket share one cap. Anyone holding a valid voucher can also call `willPay` directly (the Registry gives no way to tell a direct call from a sponsored one), which burns that key's own caps and adds to its bucket; it does not move vault funds.
- Voucher bookkeeping is in the relay's memory (free hosting, no database): the daily voucher budget and the issued-voucher cache reset on restart, the cache has no eviction (capped at 100,000 entries) and vouchers have no time expiry. The owner can invalidate all outstanding vouchers by bumping the sponsor's `epoch`, or rotate the signer.
- The relay only issues a voucher for a key's next pending nonce (a key cannot hold vouchers for future nonces) and only after the key has activated; the daily voucher budget defaults to 0.02 PROS. When that budget is used up, new bookings fall back to TargetedSponsor.
- Render's free plan sleeps the relay after idle time, so the first request can take tens of seconds; the shop page still lists times from the chain and from a cached offer list.
- Fee attribution is limited by the public RPC (no trace); see section 4.
- The 1.3 mPROS reservation per cycle is about 3.3x the real fee.
- The demo wallet keeps its key in the browser's local storage and is for testnet only.
- Rating from the web app has been exercised on chain (see `evidence/e2e-rate-2026-12-17.md`). Email login (Privy) was used by hand on the public site on 18 Dec to book (`0x8b7d66f5fc9a57c0b54b738ec6a3ec3e5215dcdfbe9080169a8026d9049e3c75`, block 34914247) and cancel (`0x4b2f459eee67a60d6a3d8dbf9e1e844ca97ec6efc9be8181a841fe79b8555b93`, block 34914358) through the voucher sponsor, with no extra signing dialog after the single Confirm click; those two receipts are in `evidence/receipts-voucher-2026-12-18.json`. Other wallet types (MetaMask-style extensions) are covered by tests only, not by a live run in the web app.

## 9. License and merge

The code is MIT licensed. The authors agree that the code may be merged into PharosNetwork/examples.
