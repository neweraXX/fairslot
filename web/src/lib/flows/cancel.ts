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

async function failedReceipt(deps: FlowDependencies, pending: PendingCancel,
  onStep: StepListener): Promise<FlowState> {
  let reason: FlowState["reason"] = "APPROVED_APP_REVERT";
  try {
    const context = await deps.evidenceContext(pending.owner, {
      eventName: "CustomerCancelled", owner: pending.owner,
    });
    const evidence = await deps.rpc.evidence(pending.hash, context);
    if (evidence.classifier === "SPONSOR_DECLINED") reason = "SPONSOR_DECLINED";
  } catch { /* Receipt status already proves this transaction failed. */ }
  return emit(onStep, { step: "failed", reason,
    message: "Cancellation transaction failed; the deposit was not refunded by this transaction. " +
      `Transaction: ${pending.hash}` });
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
    return failedReceipt(deps, pending, onStep);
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
  const key = pendingCancelKey(input.owner.address, input.bookingId);
  let broadcastHash: Hex | undefined;
  try {
    const saved = deps.storage.get(key);
    if (saved) {
      const pending = JSON.parse(saved) as PendingCancel;
      if (pending.owner?.toLowerCase() !== input.owner.address.toLowerCase() ||
        pending.bookingId?.toLowerCase() !== input.bookingId.toLowerCase())
        throw new Error("PendingCancelMismatch");
      return await confirmCancel(deps, pending, onStep);
    }
    const { record, before, signature } = await prepareCancellation(deps, input, onStep);
    assertCurrentAccount(deps, input);
    emit(onStep, { step: "sending" });
    const hash = await deps.rpc.sendCancel(input, signature);
    broadcastHash = hash;
    const pending: PendingCancel = {
      hash, owner: input.owner.address, bookingId: input.bookingId,
      amount: record.amount.toString(), balanceBefore: before.toString(),
      broadcastAt: deps.clock.nowMilliseconds(),
    };
    deps.storage.set(key, JSON.stringify(pending));
    return await confirmCancel(deps, pending, onStep);
  } catch (error) {
    let saved: string | null = null;
    try { saved = deps.storage.get(key); } catch { /* Use the in-memory broadcast hash. */ }
    const pendingHash = broadcastHash ?? (saved ? (JSON.parse(saved) as PendingCancel).hash : undefined);
    if (pendingHash) return emit(onStep, { step: "failed", reason: "UNKNOWN", hash: pendingHash,
      message: `Confirmation unknown: ${pendingHash}` });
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
    return emit(onStep, { step: "failed", reason: "UNKNOWN",
      hash: (JSON.parse(saved) as PendingCancel).hash,
      message: `Confirmation unknown: ${(error as Error).message}` });
  }
}
