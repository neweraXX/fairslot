import { recoverTypedDataAddress } from "viem";
import { domainRelay } from "@sdk/typed";
import { config } from "../../config";
import type { BookingInput, FlowDependencies } from "./types";

export interface ActivationWait {
  intervalMs: number;
  timeoutMs: number;
  sleep: (ms: number) => Promise<void>;
}
const defaultWait: ActivationWait = {
  intervalMs: 1_500,
  timeoutMs: 60_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function ensureSessionKey(
  deps: FlowDependencies,
  key: BookingInput["sessionKey"],
  wait: ActivationWait | undefined = defaultWait,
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
  if (activation.status === "confirmed") return;
  // The relay accepted the request but the 1 wei transfer may still be in flight: poll until it is
  // confirmed instead of giving up after one look (a first click used to end as "outcome unknown").
  const limits = wait ?? defaultWait;
  let waited = 0;
  while (waited < limits.timeoutMs) {
    const result = await deps.relay.activation(key.address);
    if (result.status === "confirmed") return;
    await limits.sleep(limits.intervalMs);
    waited += limits.intervalMs;
  }
  throw new Error("ActivationPending");
}
