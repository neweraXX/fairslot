import { verifyOffer, isHeadStale } from "@sdk/offer-check";
import type { Offer } from "@sdk/typed";
import { config } from "../config";
import { latestBlock, slotState } from "./chain";
import { encodeAbiParameters, keccak256, type Hex } from "viem";

export async function verifyRelayOffer(
  offer: Offer,
  shopSignature: Hex,
  resourceIds: readonly Hex[],
) {
  const block = await latestBlock();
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
  const slotKey = keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }, { type: "uint64" }],
      [offer.shop, offer.resourceId, offer.start],
    ),
  );
  const state = await slotState(slotKey);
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

export function configuredResourceIds(): Hex[] {
  return config.resources.map((resource) =>
    keccak256(new TextEncoder().encode(resource)),
  );
}
