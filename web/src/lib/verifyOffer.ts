import { verifyOffer, isHeadStale } from "@sdk/offer-check";
import type { Offer } from "@sdk/typed";
import { config } from "../config";
import { latestBlock, slotState, slotStates } from "./chain";
import { encodeAbiParameters, keccak256, type Hex } from "viem";

type Head = { number: bigint; timestamp: bigint };

function offerSlotKey(offer: Offer): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint64" }],
      [offer.shop, offer.resourceId, offer.start],
    ),
  );
}

async function verifyWith(
  offer: Offer,
  shopSignature: Hex,
  resourceIds: readonly Hex[],
  block: Head,
  state: number | bigint,
) {
  const errors = await verifyOffer({
    offer,
    shopSignature,
    config: {
      book: config.book,
      shop: config.shopAddress,
      resources: resourceIds,
      deposit: config.deposit,
      feeBps: config.feeBps,
    },
    latestBlock: { timestamp: block.timestamp },
  });
  if (Number(state) !== 0) errors.push("SLOT_NOT_AVAILABLE");
  const staleHead = isHeadStale({ timestamp: block.timestamp }, Date.now());
  return {
    valid: errors.length === 0,
    errors,
    staleHead,
    blockNumber: block.number,
    blockTimestamp: block.timestamp,
    slotState: state,
  };
}

export async function verifyRelayOffer(
  offer: Offer,
  shopSignature: Hex,
  resourceIds: readonly Hex[],
) {
  const block = await latestBlock();
  const state = (await slotState(offerSlotKey(offer))) as number | bigint;
  return verifyWith(offer, shopSignature, resourceIds, block, state);
}

/** Verifies a whole list with 2 RPC calls in total (one head, one Multicall3). */
export async function verifyRelayOffers(
  rows: { offer: Offer; shopSignature: Hex }[],
  resourceIds: readonly Hex[],
  head?: Head,
) {
  const [block, states] = await Promise.all([
    head ?? latestBlock(),
    slotStates(rows.map((row) => offerSlotKey(row.offer))),
  ]);
  return Promise.all(rows.map((row, index) =>
    verifyWith(row.offer, row.shopSignature, resourceIds, block, states[index]!)));
}

export function configuredResourceIds(): Hex[] {
  return config.resources.map((resource) =>
    keccak256(new TextEncoder().encode(resource)),
  );
}
