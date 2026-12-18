# FairSlot

FairSlot is a Pharos Atlantic appointment deposit prototype. Its Solidity contracts are deployed on chain ID `688689`: Book `0x19f36BcE7eD1837922262F54fcb704EE8aCb826c` and Token `0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f`.

**Try it without a wallet:** https://neweraxx.github.io/fairslot/ (pick a time, choose "Try instantly", confirm; the customer pays 0 PROS). The "Judge view" page shows recorded on-chain evidence and re-reads the chain. Evidence for every claim, the boundary cases with receipts, the fee-attribution explanation, measurements and the exact reproduction commands are in [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md).

The code has these parts:

- `contracts/` holds the Solidity contracts: Book, Token and `FairSlotVoucherSponsor` (our own Atlantic-compliant sponsor policy; it verifies a relay-signed EIP-712 voucher and never reads other contracts), with Foundry tests.
- `web/` is the static React app (shop, wallet choice, confirmation, result, manage and cancel, Judge view, shop statistics); run it in Docker as described in `web/README.md`.
- `sdk/` implements Pharos type `0x53` RLP signing and parsing, contract typed data and calldata, preflight, evidence, and JSON-RPC access. Typed signing supports local accounts, EIP-1193 wallets, and Privy-style sign functions; signatures are recovered against the original typed data before use. Evidence checks canonical transaction data and labels whole-block fee inference explicitly.
- `relay/` is a built-in Node HTTP service. It activates a session key with one wei, reconciles pending work against chain state, can publish a pre-signed demo offer manifest, and (when `VOUCHER_SPONSOR` and `VOUCHER_SIGNER_KEY` are set) signs sponsor vouchers at `POST /voucher` after simulating the booking call.
- `cli/` verifies evidence, measures sponsored and self-paid cycles, reproduces boundary cases, and scans the worktree and history for secrets and for personal local filesystem paths.

## Build and offline tests

Everything runs in Docker with Node 22, so nothing is installed on the host. `npm ci` and the first `npm run build` need the network (the build downloads the Solidity compiler once and caches it in `.home/`); after that, the tests run fully offline.

```sh
docker run --rm -v "$PWD":/work -w /work node:22-bookworm npm ci
docker run --rm -v "$PWD":/work -w /work node:22-bookworm npm run build
docker run --rm --network none -v "$PWD":/work -w /work node:22-bookworm npm test
docker run --rm --network none -v "$PWD":/work -w /work node:22-bookworm bash ./forge.sh test
```

`npm test` builds strict TypeScript, then runs Node's built-in test runner. The type `0x53` codec is checked against golden vectors generated from the official Pharos starter (`sdk/test/vectors/starter.json`, used by `sdk/tx53.test.ts`). The TypeScript suite uses committed public fixtures or local RPC mocks and does not contact Atlantic. `test/DigestVectors.t.sol` writes the Solidity digest vectors to `sdk/test/vectors/contracts.json`; the TypeScript tests compare every Book and Token digest against those vectors.

Re-check the recorded Atlantic evidence against the live chain (read-only, no key needed):

```sh
docker run --rm -v "$PWD":/work -w /work -e RPC_URL=https://atlantic.dplabs-internal.com \
  node:22-bookworm npm run cli -- verify --evidence evidence/receipts-2026-12-17.json
docker run --rm -v "$PWD":/work -w /work -e RPC_URL=https://atlantic.dplabs-internal.com \
  node:22-bookworm npm run cli -- verify --evidence evidence/receipts-voucher-2026-12-18.json
```

## CLI

Set `RPC_URL` for live commands. Live measurement and boundary runs also need `FUNDER_PRIVATE_KEY`; never place it in the repository. Gas price caps are integer wei values.

```sh
npm run cli -- verify --evidence evidence/receipts-2026-12-17.json
npm run cli -- measure --cycles 10 --mode both --payer 0x... --dry-run
npm run cli -- measure --cycles 10 --mode both --payer 0x... --gas-price-cap 2000000000
npm run cli -- boundary --dry-run
npm run cli -- boundary --payer 0x... --gas-price-cap 2000000000
git log -p --all | docker run --rm -i -v "$PWD":/work -w /work node:22-bookworm node dist/cli/index.js check-secrets --stdin
```

Run the CLI inside the same Docker image as above (`docker run ... node:22-bookworm npm run cli -- ...`). `verify` is read-only and checks each evidence transaction and receipt against RPC data, then compares Book/Token runtime bytecode with the local build after masking immutable references. `measure --dry-run` uses deterministic mock gas data. Live measurement creates fresh accounts, estimates the required funder balance before sending, records setup and cycle transactions, and writes JSON plus Markdown under `evidence/`. Sponsored gas quota is reported as `gasLimit × maxFeePerGas`; it is not the final fee. `boundary --dry-run` writes simulated records; a live boundary run sends an approved sponsored app revert and checks that the customer's token balance is unchanged, then records a preflight block without broadcasting it.

Install the pre-push hook after building with `cp scripts/pre-push .git/hooks/pre-push && chmod +x .git/hooks/pre-push`. It pipes host Git history to `check-secrets --stdin`; that command also scans the worktree. `KEYS_FILE` may point to a worktree file containing known key values; matching values are reported by location only.

## Relay

Copy `relay/.env.example` to a private environment file and set a dedicated relay key, RPC URL, host/origin allowlists, rate limits, and balance/budget thresholds. `RELAY_TRUST_PROXY` enables proxy-derived client IP parsing; keep it off unless the service is behind a trusted proxy. `RELAY_OFFERS_ENABLED` controls `GET /offers`; when enabled, set a distinct `SHOP_DEMO_PRIVATE_KEY`, `OFFERS_BOOK_ADDRESS`, and fee/cache settings. `/offers` only serves the pre-signed manifest and ignores client offer payloads. Activation status is available at `GET /activation/:k`. Pending reservations stay held until reconciled. After restart, the relay pauses while pending nonce exceeds latest and builds a daily budget upper bound from nonce history and the UTC boundary block.

## Known limits

Atlantic requires a sender account to have received at least one wei. If `willPay` rejects at execution, the transaction may still be included and the sender can pay. Preflight is a point-in-time simulation; it cannot guarantee later sponsor approval. Evidence checks transaction/receipt hashes, the canonical block, chain id, expected Book/Token code hashes, and configured emitters/events. Fee attribution is reported in three confidence levels: `SPONSOR_RESERVED` records a sponsor quota reservation (not the fee paid), `INFERRED_FROM_BALANCE` is explicitly whole-block inference that cannot exclude internal transfers on this RPC, and `UNKNOWN` means evidence is insufficient. The voucher sponsor shares 64 quota buckets between senders, and its relay keeps voucher bookkeeping in memory (see SUBMISSION_PROOF.md section 8). The contract has shared storage hot spots and no sweep path for accidental token transfers. The prototype does not prove that a customer used the service or that a review comment remains available.
