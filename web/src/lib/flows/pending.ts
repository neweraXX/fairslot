import type {
  BookingInput,
  BookingStorage,
  FlowDependencies,
  FlowState,
  StepListener,
  StoredPendingBooking,
} from "./types";
import { classifyFlowError } from "./errors";

const pendingPrefix = "fairslot.pending-booking:";

export function pendingBookingKey(owner: string, offerId: bigint): string {
  return `${pendingPrefix}${owner.toLowerCase()}:${offerId}`;
}

export function encodePendingBooking(value: StoredPendingBooking): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item,
  );
}

function decodePendingBooking(value: string): StoredPendingBooking {
  return JSON.parse(value, (key, item: unknown) => {
    if (["start", "end", "deposit", "cancelBy", "offerId", "expiry"].includes(key)) {
      return BigInt(String(item));
    }
    return item;
  }) as StoredPendingBooking;
}

export function readPendingBooking(
  storage: BookingStorage,
  owner: string,
  offerId: bigint,
): StoredPendingBooking | null {
  const value = storage.get(pendingBookingKey(owner, offerId));
  return value ? decodePendingBooking(value) : null;
}

export async function resumeBooking(
  deps: FlowDependencies,
  input: BookingInput,
  onStep: StepListener,
): Promise<FlowState> {
  const pending = readPendingBooking(
    deps.storage,
    input.owner.address,
    input.offer.offerId,
  );
  if (!pending) return emit(onStep, { step: "failed", reason: "UNKNOWN" });
  emit(onStep, { step: "confirming", hash: pending.hash });
  try {
    const receipt = await deps.rpc.receipt(pending.hash);
    if (!receipt) return emit(onStep, {
      step: "failed", reason: "UNKNOWN", hash: pending.hash,
    });
    if (receipt.status !== "success") {
      const context = await deps.evidenceContext(pending.owner, {
        eventName: "Booked", owner: pending.owner,
      });
      const evidence = await deps.rpc.evidence(pending.hash, context);
      throw new Error(evidence.classifier ?? "UNKNOWN");
    }
    const event = receipt.events.find((entry) => entry.name === "Booked");
    const bookingId = event?.args.bookingId as `0x${string}` | undefined;
    const owner = event?.args.owner as string | undefined;
    if (!bookingId || owner?.toLowerCase() !== pending.owner.toLowerCase()) {
      throw new Error("BookedEventMismatch");
    }
    const context = await deps.evidenceContext(pending.owner, {
      eventName: "Booked",
      owner: pending.owner,
      bookingId,
    });
    const evidence = await deps.rpc.evidence(pending.hash, context);
    if (
      evidence.validity !== "VALID" ||
      evidence.status !== 1 ||
      evidence.eventStatus !== "MATCHED"
    ) {
      throw new Error("EvidenceInvalid");
    }
    deps.storage.remove(
      pendingBookingKey(pending.owner, pending.offer.offerId),
    );
    return emit(onStep, {
      step: "confirmed",
      hash: pending.hash,
      bookingId,
      evidence,
    });
  } catch (error) {
    return emit(onStep, classifyFlowError(error));
  }
}

function emit(listener: StepListener, state: FlowState): FlowState {
  listener(state);
  return state;
}
