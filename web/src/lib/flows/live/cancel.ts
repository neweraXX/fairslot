// Customer cancellation: sign a CANCEL action, preflight it, send it through the sponsor.
import type { Hex } from "viem";
import { calldata, signatures } from "@sdk/fairslot";
import type { CustomerAction } from "@sdk/typed";
import { sendSponsoredTransaction } from "@sdk/sponsored-send";
import { config } from "../../../config";
import type { CancelInput } from "../types";
import { preparePreflight } from "./preflight";
import type { Reads } from "./reads";
import { transactionOptions, zeroBytes32 } from "./shared";

const CANCEL_ACTION = 1;
const ONE_HOUR = 3600n;

export function createCancelSteps(reads: Reads) {
  // The signed action is kept so preflight and send use exactly the same payload.
  const actions = new Map<string, CustomerAction>();

  function actionFor(input: CancelInput): CustomerAction {
    const action = actions.get(input.bookingId);
    if (!action) throw new Error("CancelActionMissing");
    return action;
  }

  return {
    async prepareCancel(input: CancelInput, nonce: bigint) {
      const head = await reads.latestBlock();
      const action: CustomerAction = {
        bookingId: input.bookingId,
        action: CANCEL_ACTION,
        stars: 0,
        commentHash: zeroBytes32,
        executor: input.sessionKey.address,
        nonce,
        deadline: head.timestamp + ONE_HOUR,
      };
      actions.set(input.bookingId, action);
      return signatures.customerAction(input.owner, config.chainId, action);
    },

    async preflightCancel(input: CancelInput, signature: Hex) {
      const data = calldata.cancel(actionFor(input), signature);
      await preparePreflight(config.book, data, input.sessionKey);
    },

    async sendCancel(input: CancelInput, signature: Hex) {
      const sent = await sendSponsoredTransaction(
        transactionOptions,
        input.sessionKey,
        config.customerSponsor,
        "0x",
        config.book,
        calldata.cancel(actionFor(input), signature),
      );
      return sent.hash;
    },
  };
}
