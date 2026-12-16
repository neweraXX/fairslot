// Production wiring for the booking and cancel flows: real RPC, relay and wallet.
import type { Address, Hex } from "viem";
import { buildEvidence, type EvidenceContext } from "@sdk/evidence";
import type { TypedSigner } from "@sdk/signer";
import { rpc } from "../chain";
import { activate, activationStatus, challenge } from "../relay";
import type { FlowDependencies } from "./types";
import { createBookingSteps } from "./live/booking";
import { createCancelSteps } from "./live/cancel";
import { createRateSteps } from "./live/rate";
import { buildEvidenceContext, verifyOfferAgainstConfig } from "./live/context";
import { readDecodedEvents } from "./live/events";
import { createReads } from "./live/reads";

const NO_ACCOUNT = "0x0000000000000000000000000000000000000000" as Address;

export function createLiveFlowDependencies(
  getOwner: () => TypedSigner | null,
): FlowDependencies {
  const reads = createReads();
  const dependencies = {
    rpc: {
      ...reads,
      ...createBookingSteps(reads),
      ...createCancelSteps(reads),
      ...createRateSteps(reads),
      receipt: readDecodedEvents,
      evidence: (hash: Hex, context: EvidenceContext) =>
        buildEvidence(rpc, hash, context),
    },
    relay: { challenge, activate, activation: activationStatus },
    clock: {
      nowSeconds: () => BigInt(Math.floor(Date.now() / 1000)),
      nowMilliseconds: () => Date.now(),
    },
    storage: {
      get: (key: string) => sessionStorage.getItem(key),
      set: (key: string, value: string) => sessionStorage.setItem(key, value),
      remove: (key: string) => sessionStorage.removeItem(key),
    },
    verifyOffer: verifyOfferAgainstConfig,
    evidenceContext: buildEvidenceContext,
    accountAddress: () => getOwner()?.address ?? NO_ACCOUNT,
  };
  return dependencies as unknown as FlowDependencies;
}
