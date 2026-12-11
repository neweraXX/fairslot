import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { BOOK_TYPES, CHAIN_ID, hashOffer, type Offer } from "./typed.js";

export interface OfferCheckConfig {
  book: Address;
  shop: Address;
  resources: readonly Hex[];
  deposit: bigint;
  feeBps: number;
  isRevoked?: boolean;
}
export interface OfferCheckInput {
  offer: Offer;
  shopSignature: Hex;
  config: OfferCheckConfig;
  latestBlock: { timestamp: bigint };
}

export async function verifyOffer(input: OfferCheckInput): Promise<string[]> {
  const { offer, config, latestBlock } = input;
  const errors: string[] = [];
  try {
    const signer = await recoverTypedDataAddress({
      domain: { name: "FairSlot", version: "1", chainId: CHAIN_ID, verifyingContract: config.book },
      types: { Offer: BOOK_TYPES.Offer } as never,
      primaryType: "Offer",
      message: offer as never,
      signature: input.shopSignature,
    } as never);
    if (signer.toLowerCase() !== config.shop.toLowerCase()) errors.push("SHOP_SIGNER_MISMATCH");
  } catch { errors.push("SHOP_SIGNATURE_INVALID"); }
  if (offer.shop.toLowerCase() !== config.shop.toLowerCase()) errors.push("OFFER_SHOP_FIELD_MISMATCH");
  if (config.isRevoked) errors.push("OFFER_REVOKED");
  if (!input.config.resources.some((resource) => resource.toLowerCase() === offer.resourceId.toLowerCase())) errors.push("RESOURCE_NOT_ALLOWED");
  if (offer.end !== offer.start + 1800n || offer.start % 1800n !== 0n) errors.push("INVALID_SLOT_GRID");
  if (offer.deposit !== config.deposit) errors.push("DEPOSIT_MISMATCH");
  if (offer.feeBps !== config.feeBps || offer.feeBps > 500) errors.push("FEE_BPS_MISMATCH");
  if (offer.expiry <= latestBlock.timestamp) errors.push("OFFER_EXPIRED");
  if (offer.start <= latestBlock.timestamp) errors.push("SLOT_STARTED");
  if (offer.cancelBy < latestBlock.timestamp + 600n) errors.push("CANCEL_DEADLINE_TOO_CLOSE");
  if (offer.cancelBy > offer.start) errors.push("CANCEL_AFTER_START");
  return errors;
}

export { hashOffer };

export function isHeadStale(latestBlock: { timestamp: bigint }, nowMs: number): boolean {
  return Math.abs(Number(latestBlock.timestamp) * 1000 - nowMs) > 60_000;
}
