import { Check, CircleAlert, Minus } from "lucide-react";
import type { FlowState } from "../lib/flows/types";
import type { OfferCheck } from "../hooks/useOfferChecks";
import { hasBookedEvidence } from "../ui/bookingEvidence";

const steps = [
  { label: "Get demo tokens", hint: "Only if your balance is low", stage: "claim" },
  { label: "Authorize deposit", hint: "Only if approval is needed", stage: "permit" },
  { label: "Confirm booking", hint: "Sign the booking intent", stage: "bookIntent" },
  { label: "Sending", hint: "Broadcast and wait for a receipt", stage: "sending" },
  { label: "Confirmed", hint: "Receipt and booking event verified", stage: "confirmed" },
] as const;
const order = ["idle", "verifyingOffer", "ensuringSessionKey", "claim", "permit",
  "bookIntent", "preflight", "sending", "confirming", "confirmed"];

export function bookingStepStatus(flow: FlowState, stage: string, failedAt = "idle") {
  if (stage === "confirmed" && flow.step === "confirmed" && !hasBookedEvidence(flow)) return "idle";
  if (flow.skipped?.includes(stage as "claim" | "permit")) return "skipped";
  if (flow.step === "failed") {
    const last = failedAt === "preflight" ? "bookIntent" : failedAt === "confirming" ? "sending"
      : failedAt;
    if (stage === last) return "failed";
    return order.indexOf(stage) < order.indexOf(last) ? "done" : "idle";
  }
  const current = order.indexOf(flow.step);
  const target = order.indexOf(stage);
  if (stage === "sending" && flow.step === "confirming") return "active";
  if (stage === "bookIntent" && flow.step === "preflight") return "active";
  if (current > target) return "done";
  if (current === target) return "active";
  return "idle";
}

export function BookingProgress({ flow, checks, failedAt = "idle" }: {
  flow: FlowState; checks: OfferCheck[]; failedAt?: string;
}) {
  const current = steps.find((step) => bookingStepStatus(flow, step.stage, failedAt) === "active");
  const failed = steps.find((step) => bookingStepStatus(flow, step.stage, failedAt) === "failed");
  const status = flow.step === "failed" ? `Booking stopped at ${failed?.label ??
    (failedAt === "ensuringSessionKey" ? "setup" : "offer checks")}`
    : hasBookedEvidence(flow) ? "Booking confirmed"
      : flow.step === "confirmed" ? "Confirmation unknown"
      : flow.step === "verifyingOffer" ? "Checking offer"
        : flow.step === "ensuringSessionKey" ? "Preparing session key"
    : current ? `${current.label}: ${flow.step === "confirming" ? "waiting for receipt" : "in progress"}`
      : checks.some((check) => check.status === "checking") ? "Checking offer"
        : "Ready to confirm booking";
  return <>
    <h2>Booking progress</h2>
    <p className="muted">Follow each step as your booking moves forward.</p>
    <p className="confirm-live-status" role="status" aria-live="polite">{status}</p>
    <ol className="confirm-steps">
      {steps.map((step, index) => {
        const state = bookingStepStatus(flow, step.stage, failedAt);
        return <li key={step.stage} className={`confirm-step is-${state}`} data-step-state={state}>
          <span className="step-mark" aria-hidden="true">{state === "done" ? <Check size={15} />
            : state === "skipped" ? <Minus size={15} />
              : state === "failed" ? <CircleAlert size={15} /> : index + 1}</span>
          <span><strong>{step.label}</strong><small>{state === "skipped" ? "Skipped" : step.hint}</small></span>
        </li>;
      })}
    </ol>
  </>;
}
