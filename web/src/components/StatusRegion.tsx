import type { FlowState } from "../lib/flows/types";
import { IS_MOCK } from "../config";
import { failureText } from "../screens/States";
import { hasBookedEvidence, hasCancelledEvidence, hasRatedEvidence } from "../ui/bookingEvidence";
import type { Address } from "viem";
import type { Slot } from "../ui/format";

export function hasMatchingBookingResult(flow: FlowState, owner: Address | undefined, slot: Slot): boolean {
  if (!hasBookedEvidence(flow) || !owner || !flow.bookingId || !flow.evidence) return false;
  if (flow.hash && flow.evidence.hash.toLowerCase() !== flow.hash.toLowerCase()) return false;
  return !!flow.evidence.events?.some((event) => event.name === "Booked" &&
    String(event.args.bookingId).toLowerCase() === flow.bookingId!.toLowerCase() &&
    String(event.args.owner).toLowerCase() === owner.toLowerCase() &&
    String(event.args.start) === String(slot.start) && String(event.args.end) === String(slot.end));
}

export function StatusRegion({ flow, bookingOwner, bookingSlot }: {
  flow: FlowState; bookingOwner?: Address; bookingSlot?: Slot;
}) {
  const booked = bookingSlot ? hasMatchingBookingResult(flow, bookingOwner, bookingSlot) : hasBookedEvidence(flow);
  const text = flow.reason
    ? (flow.reason === "TIMEOUT" || flow.reason === "UNKNOWN") && !flow.hash
      ? "Booking stopped before sending. Try again."
      : failureText(flow.reason)
    : flow.step === "confirming"
      ? "Transaction sent. Waiting for a receipt."
      : booked
        ? IS_MOCK
          ? "Mock chain booking confirmed."
          : "Booking confirmed."
        : hasCancelledEvidence(flow)
          ? "Refund confirmed."
          : hasRatedEvidence(flow)
            ? "Rating recorded."
            : flow.step === "confirmed"
              ? "Confirmation unknown. Check transaction evidence."
              : "";
  return (
    <div className="sr-status" role="status" aria-live="polite">
      {text}
    </div>
  );
}
