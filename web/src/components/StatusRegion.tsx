import type { FlowState } from "../lib/flows/types";
import { IS_MOCK } from "../config";
import { failureText } from "../screens/States";
import { hasBookedEvidence, hasCancelledEvidence, hasRatedEvidence } from "../ui/bookingEvidence";

export function StatusRegion({ flow }: { flow: FlowState }) {
  const text = flow.reason
    ? failureText(flow.reason)
    : flow.step === "confirming"
      ? `Confirming transaction ${flow.hash ?? ""}`
      : hasBookedEvidence(flow)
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
