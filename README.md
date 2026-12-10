# FairSlot

Gasless booking deposits on Pharos Atlantic (chainId 688689), Track 3 of the "Build Gasless on Pharos" developer challenge.

A customer holding **0 PROS** books a slot at a shop and puts down a deposit in a stablecoin. The customer's main wallet only signs EIP-712 messages (an ERC-2612 permit plus a booking intent). A browser session key sends the native sponsored transaction (type `0x53`). Refunds always go back to the main wallet, never to the session key. Only customers who actually paid a deposit can rate a shop, once per booking.

> Status: contracts deployed and verified. The SDK, relay and web demo are in progress.

## Deployed contracts (Pharos Atlantic)

| Contract | Address |
|---|---|
| FairSlotBook | [`0x19f36BcE7eD1837922262F54fcb704EE8aCb826c`](https://atlantic.pharosscan.xyz/address/0x19f36BcE7eD1837922262F54fcb704EE8aCb826c) |
| FairSlotToken (`fsUSD`, demo stablecoin) | [`0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f`](https://atlantic.pharosscan.xyz/address/0xD40c93ebDAad21De7284CDCc7A49fb3Ff4482c1f) |

Source is verified on the explorer (solc 0.8.28, optimizer 200 runs, viaIR, EVM `paris`).

## How it works

- **FairSlotBook**
  - Shops publish signed `Offer`s.
  - A customer's signed `BookIntent` pulls the deposit via permit and books a 30-minute grid slot (`AVAILABLE → BOOKED`).
  - The customer can cancel and get a refund.
  - The shop can cancel: the customer gets a full refund and the slot becomes `CLOSED`.
  - After the slot, the booking settles to the shop (minus a fee that rounds down).
  - Customers rate 1–5 stars, and only for their own paid booking.
- **Executor binding:** every intent names `executor == msg.sender`, so a signed intent cannot be replayed by another relayer or session key.
- **Nonces:** each signer has its own nonce bitmap.
- **Signatures:** must be exactly 65 bytes; this is checked before the signature is copied.
- **Admin:** no owner, no upgrade path, and no admin withdrawal of deposits. The treasury can only withdraw accrued fees.
- **Bookkeeping:** `totalLiabilities` is updated on every branch, so the contract always knows how much it owes customers.
- **FairSlotToken:** an ERC-20 with permit (`fsUSD`, 6 decimals). `claimFor` gives each owner 50 fsUSD once, through a signed claim bound to the executor.

## Tests

The suite has 62 Foundry tests:

| Area | What it covers |
|---|---|
| Unit | Booking, token and signature behaviour |
| Fuzz | Randomised inputs |
| Invariant | Money conservation, checked against an independent ledger |
| Mutation | Proves the invariant catches a deliberately buggy contract |
| Attack | Replay, wrong executor, reentrancy and adversarial tokens |

Run them in Docker:

```bash
docker run --rm -v "$PWD":/w -w /w node:22-bookworm sh -c "npm ci && sh forge.sh test"
```

`forge.sh` runs the real forge binary from `@foundry-rs/forge` with a repo-local `HOME`.

## Known limitations

- The TargetedSponsor has no per-sender quota, so the app itself must limit spam. Rate limits live in the relay (in progress).
- `fsUSD` is a free demo token, so a squatter can hold slots at no real cost. With a real stablecoin the deposit is the cost.

## License

MIT
