import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import {
  BOOK_TYPES,
  TOKEN_TYPES,
  digestBook,
  digestToken,
  domainBook,
  domainToken,
  hashOffer,
} from "./typed.js";

type ContractDigestVectors = {
  chainId: number;
  book: Address;
  token: Address;
  offerStructHash: Hex;
  offerDigest: Hex;
  bookIntentDigest: Hex;
  customerActionDigest: Hex;
  shopCancelDigest: Hex;
  revokeOfferDigest: Hex;
  withdrawDigest: Hex;
  claimDigest: Hex;
  permitDigest: Hex;
};

const vectors = JSON.parse(
  readFileSync("sdk/test/vectors/contracts.json", "utf8"),
) as ContractDigestVectors;

const offer = {
  shop: "0x000000000000000000000000000000000000beef" as Address,
  resourceId: ("0x" + "00".repeat(31) + "01") as Hex,
  start: 1_800_000_000n,
  end: 1_800_001_800n,
  deposit: 5_000_000n,
  cancelBy: 1_799_999_000n,
  feeBps: 125,
  offerId: 17n,
  expiry: 1_799_000_000n,
};
const owner = "0x00000000000000000000000000000000000a11ce" as Address;
const executor = "0x000000000000000000000000000000000000cafe" as Address;
const bookingId = ("0x" + "00".repeat(31) + "02") as Hex;
const commentHash = ("0x" + "00".repeat(31) + "03") as Hex;
const deadline = 1_900_000_000n;
const computedOfferHash = hashOffer(offer);

test("matches Solidity hashOffer struct hash vector", () => {
  assert.equal(computedOfferHash, vectors.offerStructHash);
});

test("matches Solidity Offer EIP-712 digest vector", () => {
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "Offer", offer),
    vectors.offerDigest,
  );
});

test("matches Solidity BookIntent EIP-712 digest vector", () => {
  const message = {
    offerHash: computedOfferHash,
    owner,
    executor,
    nonce: 257n,
    deadline,
  };
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "BookIntent", message),
    vectors.bookIntentDigest,
  );
});

test("matches Solidity CustomerAction EIP-712 digest vector", () => {
  const message = {
    bookingId,
    action: 2,
    stars: 5,
    commentHash,
    executor,
    nonce: 513n,
    deadline,
  };
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "CustomerAction", message),
    vectors.customerActionDigest,
  );
});

test("matches Solidity ShopCancel EIP-712 digest vector", () => {
  const message = { bookingId, executor, nonce: 769n, deadline };
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "ShopCancel", message),
    vectors.shopCancelDigest,
  );
});

test("matches Solidity RevokeOffer EIP-712 digest vector", () => {
  const message = { offerId: 17n, executor, nonce: 1025n, deadline };
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "RevokeOffer", message),
    vectors.revokeOfferDigest,
  );
});

test("matches Solidity Withdraw EIP-712 digest vector", () => {
  const message = { amount: 42_000n, executor, nonce: 1281n, deadline };
  assert.equal(
    digestBook(vectors.book, vectors.chainId, "Withdraw", message),
    vectors.withdrawDigest,
  );
});

test("matches Solidity Claim EIP-712 digest vector", () => {
  const message = { owner, executor, nonce: 1537n, deadline };
  assert.equal(
    digestToken(vectors.token, vectors.chainId, "Claim", message),
    vectors.claimDigest,
  );
});

test("matches Solidity ERC-2612 Permit EIP-712 digest vector", () => {
  const message = {
    owner,
    spender: vectors.book,
    value: 5_000_000n,
    nonce: 0n,
    deadline,
  };
  assert.equal(
    digestToken(vectors.token, vectors.chainId, "Permit", message),
    vectors.permitDigest,
  );
});

test("exposes the exact contract type names and EIP-712 domains", () => {
  assert.deepEqual(Object.keys(BOOK_TYPES), [
    "Offer",
    "BookIntent",
    "CustomerAction",
    "ShopCancel",
    "RevokeOffer",
    "Withdraw",
  ]);
  assert.deepEqual(Object.keys(TOKEN_TYPES), ["Claim", "Permit"]);
  assert.equal(domainBook(vectors.chainId, vectors.book).name, "FairSlot");
  assert.equal(
    domainToken(vectors.chainId, vectors.token).name,
    "FairSlot USD",
  );
});
