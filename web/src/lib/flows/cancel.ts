import type { Address, Hex } from "viem";
import type { CancelInput, FlowDependencies, FlowState, StepListener } from "./types";
import { ensureSessionKey } from "./session";
import { classifyFlowError } from "./errors";
import { config } from "../../config";

/** What is stored BEFORE the receipt is awaited, so a reload or timeout can resume by hash. */
interface PendingCancel {
  hash: Hex;
  owner: Address;
  bookingId: Hex;
  /** Deposit being refunded, as a decimal string (token units). */
  amount: string;
  /** Owner token balance before the cancellation, as a decimal string. */
  balanceBefore: string;
  broadcastAt: number;
}

export function pendingCancelKey(owner: string, bookingId: string): string {
  return `fairslot.pending-cancel:${owner.toLowerCase()}:${bookingId.toLowerCase()}`;
}

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

function assertCurrentAccount(deps: FlowDependencies, input: CancelInput): void {
  if (deps.accountAddress().toLowerCase() !== input.owner.address.toLowerCase()) {
    throw new Error("AccountChanged");
  }
}

async function prepareCancellation(deps: FlowDependencies, input: CancelInput, onStep: StepListener) {
  emit(onStep, { step: "verifyingOffer" });
  const head = await deps.rpc.latestBlock();
  const record = await deps.rpc.readBooking(input.bookingId);
  if (record.state !== 1) throw new Error("BookingNotFunded");
  if (record.owner.toLowerCase() !== input.owner.address.toLowerCase()) throw new Error("WrongBookingOwner");
  assertCurrentAccount(deps, input);
  if (head.timestamp >= record.cancelBy) throw new Error("CancellationDeadlinePassed");
  await ensureSessionKey(deps, input.sessionKey, deps.activationWait);
  assertCurrentAccount(deps, input);
  const before = await deps.rpc.tokenBalanceAt(input.owner.address, head.number);
  const nonce = await deps.rpc.bookNonce(input.owner.address);
  const signature = await deps.rpc.prepareCancel(input, nonce);
  await deps.rpc.preflightCancel(input, signature);
  return { record, before, signature };
}

async function failedReceipt(deps: FlowDependencies, pending: PendingCancel): Promise<never> {
  const context = await deps.evidenceContext(pending.owner, {
    eventName: "CustomerCancelled", owner: pending.owner,
  });
  const evidence = await deps.rpc.evidence(pending.hash, context);
  throw new Error(`${evidence.classifier ?? "UNKNOWN"}:${pending.hash}`);
}

async function confirmCancel(
  deps: FlowDependencies, pending: PendingCancel, onStep: StepListener,
): Promise<FlowState> {
  emit(onStep, { step: "confirming", hash: pending.hash });
  const receipt = await deps.rpc.receipt(pending.hash);
  if (!receipt) {
    // The outcome is unknown: keep the pending record and NEVER send a second cancellation.
    return emit(onStep, { step: "failed", reason: "UNKNOWN", hash: pending.hash,
      message: `Confirmation unknown: ${pending.hash}` });
  }
  const key = pendingCancelKey(pending.owner, pending.bookingId);
  if (receipt.status !== "success") {
    deps.storage.remove(key);
    return failedReceipt(deps, pending);
  }
  const cancelled = receipt.events.find((event) => event.name === "CustomerCancelled");
  if (!cancelled || String(cancelled.args.bookingId).toLowerCase() !== pending.bookingId.toLowerCase() ||
    String(cancelled.args.owner).toLowerCase() !== pending.owner.toLowerCase()) {
    throw new Error(`CustomerCancelledEventMismatch:${pending.hash}`);
  }
  const amount = BigInt(pending.amount);
  const context = await deps.evidenceContext(pending.owner, {
    eventName: "CustomerCancelled", owner: pending.owner, bookingId: pending.bookingId,
    transferFrom: config.book, transferTo: pending.owner, transferAmount: amount,
  });
  const evidence = await deps.rpc.evidence(pending.hash, context);
  const after = await deps.rpc.tokenBalanceAt(pending.owner, receipt.blockNumber);
  if (evidence.validity !== "VALID" || evidence.status !== 1 ||
    evidence.eventStatus !== "MATCHED" || after - BigInt(pending.balanceBefore) !== amount) {
    throw new Error(`CancellationEvidenceMismatch:${pending.hash}`);
  }
  deps.storage.remove(key);
  return emit(onStep, { step: "confirmed", hash: pending.hash, bookingId: pending.bookingId, evidence });
}

export async function runCancel(
  deps: FlowDependencies, input: CancelInput, onStep: StepListener,
): Promise<FlowState> {
  try {
    const { record, before, signature } = await prepareCancellation(deps, input, onStep);
    assertCurrentAccount(deps, input);
    emit(onStep, { step: "sending" });
    const hash = await deps.rpc.sendCancel(input, signature);
    const pending: PendingCancel = {
      hash, owner: input.owner.address, bookingId: input.bookingId,
      amount: record.amount.toString(), balanceBefore: before.toString(),
      broadcastAt: deps.clock.nowMilliseconds(),
    };
    deps.storage.set(pendingCancelKey(pending.owner, pending.bookingId), JSON.stringify(pending));
    return await confirmCancel(deps, pending, onStep);
  } catch (error) {
    return emit(onStep, classifyFlowError(error));
  }
}

/** Resumes a cancellation after a reload or a timeout. Looks the hash up; never broadcasts again. */
export async function resumeCancel(
  deps: FlowDependencies, input: { bookingId: Hex; owner: Address }, onStep: StepListener,
): Promise<FlowState> {
  const saved = deps.storage.get(pendingCancelKey(input.owner, input.bookingId));
  if (!saved) return emit(onStep, { step: "failed", reason: "UNKNOWN" });
  try {
    return await confirmCancel(deps, JSON.parse(saved) as PendingCancel, onStep);
  } catch (error) {
    return emit(onStep, classifyFlowError(error));
  }
}
