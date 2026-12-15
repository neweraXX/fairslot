import { recoverTypedDataAddress } from "viem";
import { domainRelay } from "@sdk/typed";
import { config } from "../../config";
import type { BookingInput, FlowDependencies } from "./types";

export async function ensureSessionKey(
  deps: FlowDependencies,
  key: BookingInput["sessionKey"],
): Promise<void> {
  const challenge = await deps.relay.challenge(key.address);
  const typedChallenge = {
    domain: domainRelay(config.chainId),
    types: {
      Challenge: [
        { name: "k", type: "address" },
        { name: "nonce", type: "bytes32" },
        { name: "expiry", type: "uint64" },
      ],
    },
    primaryType: "Challenge",
    message: {
      k: challenge.k,
      nonce: challenge.nonce,
      expiry: BigInt(challenge.expiry),
    },
  } as const;
  const signature = await key.signTypedData(typedChallenge as never);
  const recovered = await recoverTypedDataAddress({
    ...typedChallenge,
    signature,
  } as never);
  if (recovered.toLowerCase() !== key.address.toLowerCase()) {
    throw new Error("SessionKeySignatureMismatch");
  }
  const activation = await deps.relay.activate(challenge, signature);
  if (activation.status === "already_active") return;
  if (activation.status !== "confirmed") {
    const result = await deps.relay.activation(key.address);
    if (result.status !== "confirmed") throw new Error("ActivationPending");
  }
}
