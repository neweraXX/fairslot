# FairSlot

FairSlot is a Pharos Atlantic appointment deposit prototype. Its Solidity contracts are deployed on chain ID `688689`: Book `0x19f36BcE7eD1837922262F54fcb704EE8aCb826c` and Token `0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f`.

The TypeScript code has three modules:

- `sdk/` implements Pharos type `0x53` RLP signing and parsing, contract typed data and calldata, preflight, transaction classification, evidence, and JSON-RPC access.
- `relay/` is a built-in Node HTTP service. It activates a session key with one wei and persists the signed transaction in an fsynced JSONL ledger before broadcasting.
- `cli/` verifies evidence, measures sponsored and self-paid cycles, reproduces boundary cases, and scans the worktree for secrets.

## Build and offline tests

Use Node 22 through the project Docker runner:

```sh
bash /Users/ha-laptop/Desktop/hackathon-hq/tools/codex-build/drun.sh --image node:22-bookworm -- npm run build
bash /Users/ha-laptop/Desktop/hackathon-hq/tools/codex-build/drun.sh --image node:22-bookworm -- npm test
bash /Users/ha-laptop/Desktop/hackathon-hq/tools/codex-build/drun.sh --image node:22-bookworm -- bash ./forge.sh test
```

`npm test` builds strict TypeScript, then runs Node's built-in test runner. Its 95 tests use committed public fixtures or local mocks and do not contact Atlantic. `test/DigestVectors.t.sol` writes the Solidity digest vectors to `sdk/test/vectors/contracts.json`; the TypeScript tests compare every Book and Token digest against those vectors.

## CLI

Set `RPC_URL` for live commands. Live measurement and boundary runs also need `FUNDER_PRIVATE_KEY`; never place it in the repository. Gas price caps are integer wei values.

```sh
npm run cli -- verify --evidence sdk/test/fixtures/atlantic-0x53-txs.json
npm run cli -- measure --cycles 10 --mode both --payer 0x... --dry-run
npm run cli -- measure --cycles 10 --mode both --payer 0x... --gas-price-cap 2000000000
npm run cli -- boundary --dry-run
npm run cli -- boundary --payer 0x... --gas-price-cap 2000000000
git log -p --all | node dist/cli/index.js check-secrets --stdin
```

Run npm commands through `drun.sh` as in the build examples. `verify` is read-only and checks each evidence transaction and receipt against RPC data, then compares Book/Token runtime bytecode with the local build after masking immutable references. `measure --dry-run` uses deterministic mock gas data. Live measurement creates fresh accounts, estimates the required funder balance before sending, records setup and cycle transactions, and writes JSON plus Markdown under `evidence/`. Sponsored gas quota is reported as `gasLimit × maxFeePerGas`; it is not the final fee. `boundary --dry-run` writes simulated records; a live boundary run sends an approved sponsored app revert and checks that the customer's token balance is unchanged, then records a preflight block without broadcasting it.

Install the pre-push hook after building with `cp scripts/pre-push .git/hooks/pre-push && chmod +x .git/hooks/pre-push`. It pipes host Git history to `check-secrets --stdin`; that command also scans the worktree. `KEYS_FILE` may point to a worktree file containing known key values; matching values are reported by location only.

## Relay

Copy `relay/.env.example` to a private environment file and set a dedicated relay key, RPC URL, host/origin allowlists, rate limits, and balance/budget thresholds. Build, then run `node dist/relay/server.js` or build the supplied non-root Docker image. Persist `relay/data` outside an ephemeral container. The relay does not retry a timed-out broadcast. On restart it reconciles by receipt, transaction, relay nonce, and receiver balance; inconclusive rows remain reserved as `unknown` for operator review. Rate limits are process-local, so run a single relay instance unless a shared limiter is added.

## Known limits

Atlantic requires a sender account to have received at least one wei. If `willPay` rejects at execution, the transaction may still be included and the sender can pay. Preflight is a point-in-time simulation; it cannot guarantee later sponsor approval. Historical balance RPC support is required to distinguish a sponsor decline from some app reverts; missing balance evidence is classified `UNKNOWN`. The contract has shared storage hot spots and no sweep path for accidental token transfers. The prototype does not prove that a customer used the service or that a review comment remains available.
