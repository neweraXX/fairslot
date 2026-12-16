import type {
  CancelInput,
  FlowDependencies,
  FlowState,
  StepListener,
} from "./types";
import { ensureSessionKey } from "./session";
import { config } from "../../config";
import { classifyFlowError } from "./errors";

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

async function prepareCancellation(deps: FlowDependencies, input: CancelInput, onStep: StepListener) {
  emit(onStep, { step: "verifyingOffer" });
  const head = await deps.rpc.latestBlock();
  const record = await deps.rpc.readBooking(input.bookingId);
  if (record.state !== 1) throw new Error("BookingNotFunded");
  if (record.owner.toLowerCase() !== input.owner.address.toLowerCase()) throw new Error("WrongBookingOwner");
  if (deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase()) throw new Error("AccountChanged");
  if (head.timestamp >= record.cancelBy) throw new Error("CancellationDeadlinePassed");
  await ensureSessionKey(deps, input.sessionKey, deps.activationWait);
  const before = await deps.rpc.tokenBalanceAt(input.owner.address, head.number);
  const nonce = await deps.rpc.bookNonce(input.owner.address);
  const signature = await deps.rpc.prepareCancel(input, nonce);
  await deps.rpc.preflightCancel(input, signature);
  return { record, before, signature };
}

export async function runCancel(
  deps: FlowDependencies,
  input: CancelInput,
  onStep: StepListener,
): Promise<FlowState> {
  try {
    const { record, before, signature } = await prepareCancellation(deps, input, onStep);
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
    return emit(onStep, classifyFlowError(error));
  }
}
