import type {
  CancelInput,
  FlowDependencies,
  FlowState,
  StepListener,
} from "./types";
import { ensureSessionKey } from "./session";
import { config } from "../../config";

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

function failure(error: unknown): FlowState {
  const message = error instanceof Error ? error.message : "UNKNOWN";
  if (/4001|UserRejected/.test(message))
    return { step: "failed", reason: "UserRejected" };
  if (/4100|Unauthorized/.test(message))
    return { step: "failed", reason: "Unauthorized" };
  if (/4902|ChainNotAdded/.test(message))
    return { step: "failed", reason: "ChainNotAdded" };
  if (/429|503/.test(message)) return { step: "failed", reason: "RelayBusy" };
  if (/TIMEOUT|ReceiptTimeout/.test(message))
    return { step: "failed", reason: "TIMEOUT" };
  return { step: "failed", reason: "UNKNOWN", message };
}

export async function runCancel(
  deps: FlowDependencies,
  input: CancelInput,
  onStep: StepListener,
): Promise<FlowState> {
  try {
    emit(onStep, { step: "verifyingOffer" });
    const head = await deps.rpc.latestBlock();
    const record = await deps.rpc.readBooking(input.bookingId);
    if (record.state !== 1) throw new Error("BookingNotFunded");
    if (record.owner.toLowerCase() !== input.owner.address.toLowerCase()) {
      throw new Error("WrongBookingOwner");
    }
    if (
      deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase()
    ) {
      throw new Error("AccountChanged");
    }
    if (head.timestamp >= record.cancelBy)
      throw new Error("CancellationDeadlinePassed");
    await ensureSessionKey(deps, input.sessionKey);

    const before = await deps.rpc.tokenBalanceAt(
      input.owner.address,
      head.number,
    );
    const nonce = await deps.rpc.bookNonce(input.owner.address);
    const signature = await deps.rpc.prepareCancel(input, nonce);
    await deps.rpc.preflightCancel(input, signature);
    const hash = await deps.rpc.sendCancel(input, signature);
    emit(onStep, { step: "confirming", hash });
    const receipt = await deps.rpc.receipt(hash);
    if (!receipt) throw new Error(`TIMEOUT:${hash}`);
    if (receipt.status !== "success")
      throw new Error(`APPROVED_APP_REVERT:${hash}`);
    const cancelled = receipt.events.find(
      (event) => event.name === "CustomerCancelled",
    );
    if (
      !cancelled ||
      String(cancelled.args.bookingId).toLowerCase() !==
        input.bookingId.toLowerCase() ||
      String(cancelled.args.owner).toLowerCase() !==
        input.owner.address.toLowerCase()
    ) {
      throw new Error("CustomerCancelledEventMismatch");
    }
    const context = await deps.evidenceContext(input.owner.address, {
      eventName: "CustomerCancelled",
      owner: input.owner.address,
      bookingId: input.bookingId,
      transferFrom: config.book,
      transferTo: input.owner.address,
      transferAmount: record.amount,
    });
    const evidence = await deps.rpc.evidence(hash, context);
    const after = await deps.rpc.tokenBalanceAt(
      input.owner.address,
      receipt.blockNumber,
    );
    if (
      evidence.validity !== "VALID" ||
      evidence.status !== 1 ||
      evidence.eventStatus !== "MATCHED" ||
      after - before !== record.amount
    ) {
      throw new Error("CancellationEvidenceMismatch");
    }
    return emit(onStep, {
      step: "confirmed",
      hash,
      bookingId: input.bookingId,
      evidence,
    });
  } catch (error) {
    return emit(onStep, failure(error));
  }
}
