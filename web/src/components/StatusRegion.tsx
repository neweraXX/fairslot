import type { FlowState } from "../lib/flows/types";
import { IS_MOCK } from "../config";
import { failureText } from "../screens/States";

export function StatusRegion({ flow }: { flow: FlowState }) {
  const text = flow.reason
    ? failureText(flow.reason)
    : flow.step === "confirming"
      ? `Confirming transaction ${flow.hash ?? ""}`
      : flow.step === "confirmed"
        ? IS_MOCK
          ? "Mock chain booking confirmed."
          : "Booking confirmed."
        : "";
  return (
    <div className="sr-status" role="status" aria-live="polite">
      {text}
    </div>
  );
}
