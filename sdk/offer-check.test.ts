import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, toBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hashOffer, verifyOffer, isHeadStale, type OfferCheckConfig } from "./offer-check.js";
import { BOOK_TYPES, domainBook, type Offer } from "./typed.js";

const shop = privateKeyToAccount(`0x${"00".repeat(31)}01`);
const other = privateKeyToAccount(`0x${"00".repeat(31)}02`);
const book = "0x00000000000000000000000000000000000000b0" as Address;
const resource = keccak256(toBytes("room-1"));
const config: OfferCheckConfig = { book, shop: shop.address, resources: [resource], deposit: 5_000_000n, feeBps: 125 };
const start = 1_800_001_800n;
const baseOffer: Offer = { shop: shop.address, resourceId: resource, start, end: start + 1800n, deposit: 5_000_000n, cancelBy: start - 1200n, feeBps: 125, offerId: 7n, expiry: start - 2100n };
const latestBlock = { timestamp: start - 3600n };

async function signed(offer: Offer, signer = shop) {
  return signer.signTypedData({ domain: domainBook(688689, book), types: { Offer: BOOK_TYPES.Offer }, primaryType: "Offer", message: offer } as never);
}
async function errors(offer: Offer, configOverride: Partial<OfferCheckConfig> = {}, signer = shop, time = latestBlock) {
  return verifyOffer({ offer, shopSignature: await signed(offer, signer), config: { ...config, ...configOverride }, latestBlock: time });
}

test("accepts a correctly signed offer using the pinned Book domain", async () => {
  assert.deepEqual(await errors(baseOffer), []);
});
test("rejects a malformed shop signature", async () => {
  const failures = await verifyOffer({ offer: baseOffer, shopSignature: "0x1234" as Hex, config, latestBlock });
  assert.ok(failures.includes("SHOP_SIGNATURE_INVALID"));
});
test("hashOffer remains the struct hash for BookIntent", () => {
  assert.match(hashOffer(baseOffer), /^0x[0-9a-f]{64}$/);
});
test("rejects a signature from a signer other than configured demo shop", async () => {
  assert.ok((await errors(baseOffer, {}, other)).includes("SHOP_SIGNER_MISMATCH"));
});
test("rejects an offer.shop field that differs from the configured demo shop", async () => {
  const offer = { ...baseOffer, shop: other.address };
  assert.ok((await errors(offer)).includes("OFFER_SHOP_FIELD_MISMATCH"));
});
test("rejects an offer marked revoked by the latest chain read", async () => {
  assert.ok((await errors(baseOffer, { isRevoked: true })).includes("OFFER_REVOKED"));
});
test("rejects an offer resource outside the allowlist", async () => {
  const offer = { ...baseOffer, resourceId: keccak256(toBytes("other")) as Hex };
  assert.ok((await errors(offer)).includes("RESOURCE_NOT_ALLOWED"));
});
test("rejects an offer start outside the 1800 second grid", async () => {
  const offer = { ...baseOffer, start: start + 1n, end: start + 1801n };
  assert.ok((await errors(offer)).includes("INVALID_SLOT_GRID"));
});
test("rejects an offer whose end is not one full slot after start", async () => {
  const offer = { ...baseOffer, end: start + 3600n };
  assert.ok((await errors(offer)).includes("INVALID_SLOT_GRID"));
});
test("rejects a deposit that differs from configured sUSD", async () => {
  assert.ok((await errors({ ...baseOffer, deposit: 4_000_000n })).includes("DEPOSIT_MISMATCH"));
});
test("rejects a configured fee mismatch", async () => {
  assert.ok((await errors(baseOffer, { feeBps: 126 })).includes("FEE_BPS_MISMATCH"));
});
test("rejects fee basis points over the contract maximum", async () => {
  assert.ok((await errors({ ...baseOffer, feeBps: 501 }, { feeBps: 501 })).includes("FEE_BPS_MISMATCH"));
});
test("rejects offer expiry at or before latest block timestamp", async () => {
  assert.ok((await errors(baseOffer, {}, shop, { timestamp: baseOffer.expiry })).includes("OFFER_EXPIRED"));
});
test("rejects a start at or before latest block timestamp", async () => {
  assert.ok((await errors(baseOffer, {}, shop, { timestamp: start })).includes("SLOT_STARTED"));
});
test("requires at least ten minutes before cancellation closes", async () => {
  const offer = { ...baseOffer, cancelBy: latestBlock.timestamp + 599n };
  assert.ok((await errors(offer)).includes("CANCEL_DEADLINE_TOO_CLOSE"));
});
test("rejects a cancellation deadline later than slot start", async () => {
  assert.ok((await errors({ ...baseOffer, cancelBy: start + 1n })).includes("CANCEL_AFTER_START"));
});
test("head staleness uses block time and a one minute threshold", () => {
  assert.equal(isHeadStale({ timestamp: 1_000n }, 1_060_000), false);
  assert.equal(isHeadStale({ timestamp: 1_000n }, 1_061_000), true);
});
