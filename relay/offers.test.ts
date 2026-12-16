import assert from "node:assert/strict";
import test from "node:test";
import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { OfferService } from "./offers.js";
import { BOOK_TYPES, domainBook } from "../sdk/typed.js";
import { JsonRpcClient } from "../sdk/rpc.js";
import { DEMO_OFFER_POLICY } from "../sdk/offer-policy.js";
import { verifyOffer } from "../sdk/offer-check.js";
import { keccak256, toBytes } from "viem";

const shop = privateKeyToAccount(`0x${"00".repeat(31)}02` as Hex);
const relayKey = `0x${"00".repeat(31)}01` as Hex;
const book = "0x00000000000000000000000000000000000000b0" as Address;
const fixedNow = 1_800_000_000n;
function service(options: { enabled?: boolean; feeBps?: number; key?: Hex; blockTime?: bigint; bookedEvery?: number } = {}) {
  let slotReads = 0;
  const rpc = new JsonRpcClient("mock:", 100, 0, async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string };
    let result: unknown;
    if (request.method === "eth_getBlockByNumber") result = { timestamp: `0x${(options.blockTime ?? fixedNow).toString(16)}` };
    else if (request.method === "eth_call") {
      slotReads += 1;
      result = options.bookedEvery && slotReads % options.bookedEvery === 0 ? "0x1" : "0x0";
    } else throw new Error(`Unexpected RPC ${request.method}`);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
  });
  const instance = new OfferService({ enabled: options.enabled ?? true, privateKey: options.key ?? (`0x${"00".repeat(31)}02` as Hex), relayPrivateKey: relayKey, book, chainId: 688689, feeBps: options.feeBps ?? DEMO_OFFER_POLICY.feeBps, cacheTtlMs: 60_000, rpc, nowSeconds: () => fixedNow });
  return { instance, get slotReads() { return slotReads; } };
}

test("job signs deterministic room offers on the 1800-second grid", async () => {
  const { instance } = service();
  await instance.refresh();
  const manifest = await instance.getManifest();
  assert.equal(manifest.offers.length, 44);
  for (const row of manifest.offers) {
    const offer = Object.fromEntries(Object.entries(row.offer).map(([k, v]) => [k, ["start", "end", "deposit", "cancelBy", "feeBps", "offerId", "expiry"].includes(k) ? BigInt(String(v)) : v])) as never;
    const recovered = await recoverTypedDataAddress({ domain: domainBook(688689, book), types: { Offer: BOOK_TYPES.Offer }, primaryType: "Offer", message: offer, signature: row.shopSignature } as never);
    assert.equal(recovered, shop.address);
    assert.equal(BigInt(String(row.offer.start)) % 1800n, 0n);
    assert.equal(BigInt(String(row.offer.end)) - BigInt(String(row.offer.start)), 1800n);
  }
});
test("offers use the fixed five sUSD deposit and configured fee", async () => {
  const { instance } = service({ feeBps: 300 });
  const manifest = await instance.getManifest();
  assert.ok(manifest.offers.every(({ offer }) => offer.deposit === "5000000" && offer.feeBps === 300));
});
test("offers use the required cancellation and expiry offsets", async () => {
  const { instance } = service();
  const { offers } = await instance.getManifest();
  const offer = offers[0]!.offer;
  assert.equal(BigInt(String(offer.start)) - BigInt(String(offer.cancelBy)), 1200n);
  assert.equal(BigInt(String(offer.cancelBy)) - BigInt(String(offer.expiry)), 900n);
});
test("signed offers use deterministic identifiers for repeated refresh", async () => {
  const { instance } = service();
  const first = await instance.getManifest();
  await instance.refresh();
  const second = await instance.getManifest();
  assert.deepEqual(first.offers.map((row) => row.offer.offerId), second.offers.map((row) => row.offer.offerId));
});
test("offers omit Book slots that are already BOOKED", async () => {
  const state = service({ bookedEvery: 1 });
  const { instance } = state;
  assert.equal((await instance.getManifest()).offers.length, 0);
  assert.equal(state.slotReads, 44);
});
test("expired offer cells are omitted against latest block timestamp", async () => {
  const { instance } = service({ blockTime: fixedNow + 2000n });
  const { offers } = await instance.getManifest();
  assert.equal(offers.length, 40);
});
test("disabled offers flag returns an empty manifest without signing", async () => {
  const { instance } = service({ enabled: false });
  assert.deepEqual((await instance.getManifest()).offers, []);
});
test("offers reject fee configuration above the contract maximum", () => {
  assert.throws(() => service({ feeBps: 501 }), /OfferFeeBpsOutOfRange/);
});
test("offers reject noninteger fee configuration", () => {
  assert.throws(() => service({ feeBps: 125.5 }), /OfferFeeBpsOutOfRange/);
});
test("offers require a demo signing key distinct from the relay key", () => {
  assert.throws(() => service({ key: relayKey }), /ShopKeyMustDifferFromRelayKey/);
});

test("every offer the relay signs with the shared policy passes the web-side verifyOffer check", async () => {
  const { instance } = service();
  const { offers } = await instance.getManifest();
  assert.ok(offers.length > 0);
  const config = {
    book,
    shop: shop.address,
    resources: DEMO_OFFER_POLICY.resources.map((name) => keccak256(toBytes(name))),
    deposit: DEMO_OFFER_POLICY.deposit,
    feeBps: DEMO_OFFER_POLICY.feeBps,
  };
  for (const row of offers) {
    const offer = Object.fromEntries(Object.entries(row.offer).map(([k, v]) => [k, ["start", "end", "deposit", "cancelBy", "offerId", "expiry"].includes(k) ? BigInt(String(v)) : v])) as never;
    const errors = await verifyOffer({ offer, shopSignature: row.shopSignature, config, latestBlock: { timestamp: fixedNow } });
    assert.deepEqual(errors, [], `offer ${String(row.offer.offerId)} rejected`);
  }
});
