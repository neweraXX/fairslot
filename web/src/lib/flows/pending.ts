import type {
  BookingInput, BookingStorage, FlowDependencies, FlowState, StepListener,
  StoredPendingBooking,
} from "./types";
import { classifyFlowError } from "./errors";

const pendingPrefix = "fairslot.pending-booking:";
const completedPrefix = "fairslot.completed-booking:";

export function pendingBookingKey(owner: string, offerId: bigint): string {
  return `${pendingPrefix}${owner.toLowerCase()}:${offerId}`;
}

export function completedBookingKey(owner: string, offerId: bigint): string {
  return `${completedPrefix}${owner.toLowerCase()}:${offerId}`;
}

export function encodePendingBooking(value: StoredPendingBooking): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item);
}

function decodeBooking(value: string): StoredPendingBooking {
  return JSON.parse(value, (key, item: unknown) => {
    if (["start", "end", "deposit", "cancelBy", "offerId", "expiry"].includes(key)) {
      return BigInt(String(item));
    }
    return item;
  }) as StoredPendingBooking;
}

export function readPendingBooking(
  storage: BookingStorage, owner: string, offerId: bigint,
): StoredPendingBooking | null {
  const value = storage.get(pendingBookingKey(owner, offerId));
  return value ? decodeBooking(value) : null;
}

export function readCompletedBooking(
  storage: BookingStorage, owner: string, offerId: bigint,
): StoredPendingBooking | null {
  const value = storage.get(completedBookingKey(owner, offerId));
  return value ? decodeBooking(value) : null;
}

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}

function unresolved(
  record: StoredPendingBooking, receiptStatus: "pending" | "success",
  reason: "TIMEOUT" | "UNKNOWN", message?: string,
): FlowState {
  return { step: "failed", reason, hash: record.hash, owner: record.owner,
    skipped: record.skipped, receiptStatus, message };
}

function saveConfirmed(deps: FlowDependencies, record: StoredPendingBooking): void {
  // Keep pending if saving the completed marker fails: reload can verify its hash again.
  try {
    deps.storage.set(completedBookingKey(record.owner, record.offer.offerId),
      encodePendingBooking(record));
    deps.storage.remove(pendingBookingKey(record.owner, record.offer.offerId));
  } catch { /* Chain proof is still valid if session storage is unavailable. */ }
}

export async function resolveBooking(
  deps: FlowDependencies, record: StoredPendingBooking, onStep: StepListener,
  missingReason: "TIMEOUT" | "UNKNOWN" = "UNKNOWN",
): Promise<FlowState> {
  const base = { hash: record.hash, owner: record.owner, skipped: record.skipped };
  emit(onStep, { step: "confirming", ...base, receiptStatus: "pending" });
  let receipt;
  try {
    receipt = await deps.rpc.receipt(record.hash);
  } catch (error) {
    return emit(onStep, unresolved(record, "pending", "UNKNOWN",
      classifyFlowError(error).message));
  }
  if (!receipt) return emit(onStep, unresolved(record, "pending", missingReason));
  if (receipt.status !== "success") {
    let reason: FlowState["reason"] = "APPROVED_APP_REVERT";
    try {
      const context = await deps.evidenceContext(record.owner, {
        eventName: "Booked", owner: record.owner,
      });
      const evidence = await deps.rpc.evidence(record.hash, context);
      reason = classifyFlowError(evidence.classifier ?? "APPROVED_APP_REVERT").reason;
      if (reason === "UNKNOWN") reason = "APPROVED_APP_REVERT";
    } catch { /* The receipt itself proves the transaction reverted. */ }
    try { deps.storage.remove(pendingBookingKey(record.owner, record.offer.offerId)); }
    catch { /* A known revert remains failed even if storage cleanup is unavailable. */ }
    try { deps.storage.remove(completedBookingKey(record.owner, record.offer.offerId)); }
    catch { /* Keep reporting the chain result even if storage cleanup fails. */ }
    return emit(onStep, { step: "failed", ...base, reason, receiptStatus: "reverted" });
  }
  try {
    const booked = receipt.events.find((event) => event.name === "Booked");
    const bookingId = booked?.args.bookingId as `0x${string}` | undefined;
    const owner = booked?.args.owner as string | undefined;
    if (!bookingId || owner?.toLowerCase() !== record.owner.toLowerCase()) {
      throw new Error("BookedEventMismatch");
    }
    const context = await deps.evidenceContext(record.owner, {
      eventName: "Booked", owner: record.owner, bookingId,
    });
    const evidence = await deps.rpc.evidence(record.hash, context);
    if (evidence.validity !== "VALID" || evidence.status !== 1 ||
        evidence.eventStatus !== "MATCHED") throw new Error("EvidenceInvalid");
    saveConfirmed(deps, record);
    return emit(onStep, { step: "confirmed", ...base, bookingId, evidence,
      receiptStatus: "success" });
  } catch (error) {
    return emit(onStep, unresolved(record, "success", "UNKNOWN",
      classifyFlowError(error).message));
  }
}

export async function resumeBooking(
  deps: FlowDependencies, input: Pick<BookingInput, "owner" | "offer">,
  onStep: StepListener, fallback?: StoredPendingBooking,
): Promise<FlowState> {
  const owner = input.owner.address;
  const offerId = input.offer.offerId;
  const record = fallback ?? readPendingBooking(deps.storage, owner, offerId)
    ?? readCompletedBooking(deps.storage, owner, offerId);
  if (!record) return emit(onStep, { step: "failed", reason: "UNKNOWN",
    message: "No booking transaction is available to check. Please try again." });
  return resolveBooking(deps, record, onStep);
}

/** After a cancel is confirmed, earlier completed-booking markers of this owner must not resurface on reload. */
export function clearCompletedBookings(owner: string): void {
  try {
    const prefix = `${completedPrefix}${owner.toLowerCase()}:`;
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage unavailable: nothing to clear. */ }
}
