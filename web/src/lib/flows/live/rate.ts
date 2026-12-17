import type { Hex } from "viem";
import { calldata, signatures } from "@sdk/fairslot";
import type { CustomerAction } from "@sdk/typed";
import { config } from "../../../config";
import type { RateInput } from "../types";
import { preparePreflight } from "./preflight";
import type { Reads } from "./reads";
import { sendBookAction } from "./shared";

export function createRateSteps(reads: Reads) {
  const actions = new Map<string, CustomerAction>();
  function actionFor(input: RateInput): CustomerAction {
    const action = actions.get(input.bookingId.toLowerCase());
    if (!action) throw new Error("RateActionMissing");
    return action;
  }
  return {
    async prepareRate(input: RateInput, nonce: bigint, commentHash: Hex) {
      const head = await reads.latestBlock();
      const action: CustomerAction = {
        bookingId: input.bookingId,
        action: 2,
        stars: input.stars,
        commentHash,
        executor: input.sessionKey.address,
        nonce,
        deadline: head.timestamp + 3600n,
      };
      actions.set(input.bookingId.toLowerCase(), action);
      return signatures.customerAction(input.owner, config.chainId, action);
    },
    async preflightRate(input: RateInput, signature: Hex) {
      await preparePreflight(config.book, calldata.rate(actionFor(input), signature), input.sessionKey);
    },
    async sendRate(input: RateInput, signature: Hex) {
      const hash = await sendBookAction(input.sessionKey, calldata.rate(actionFor(input), signature), "rate");
      actions.delete(input.bookingId.toLowerCase());
      return hash;
    },
  };
}
