// Offer verification (§8.4c) and the expected-state context used to validate evidence.
import { keccak256, type Address } from "viem";
import type { EvidenceContext } from "@sdk/evidence";
import { isHeadStale, verifyOffer } from "@sdk/offer-check";
import { config } from "../../../config";
import type { BookingInput } from "../types";

const encoder = new TextEncoder();

export async function verifyOfferAgainstConfig(input: BookingInput, timestamp: bigint) {
  const errors = await verifyOffer({
    offer: input.offer,
    shopSignature: input.shopSignature,
    config: {
      book: config.book,
      shop: config.shopAddress,
      resources: config.resources.map((name) => keccak256(encoder.encode(name))),
      deposit: config.deposit,
      feeBps: config.feeBps,
    },
    latestBlock: { timestamp },
  });
  // Block time is the authority; a stale head means the browser clock cannot be trusted.
  if (isHeadStale({ timestamp }, Date.now())) errors.push("HEAD_STALE");
  return errors;
}

export async function buildEvidenceContext(
  owner: Address,
  expectedAction: EvidenceContext["expectedAction"],
): Promise<EvidenceContext> {
  // Fixed hashes from the deployment, not whatever code is on chain right now.
  return {
    owner,
    token: config.token,
    book: config.book,
    expectedAction,
    expectedBookCodeHash: config.bookCodeHash,
    expectedTokenCodeHash: config.tokenCodeHash,
  };
}
