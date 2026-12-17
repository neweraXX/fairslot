import { Check, CircleAlert, Minus } from "lucide-react";
import type { FlowState } from "../lib/flows/types";
import type { OfferCheck } from "../hooks/useOfferChecks";
import { hasBookedEvidence } from "../ui/bookingEvidence";
import { config } from "../config";

const steps = [
  { label: "Checking offer", stage: "verifyingOffer", hint: "Verify the available time" },
  { label: "Preparing your session", stage: "ensuringSessionKey",
    hint: "One-time setup, can take up to a minute" },
  { label: "Get demo tokens", stage: "claim", hint: "Only if your balance is low" },
  { label: "Authorize deposit", stage: "permit", hint: "Only if approval is needed" },
  { label: "Confirm booking", stage: "bookIntent", hint: "Sign the booking intent" },
  { label: "Checking before sending", stage: "preflight", hint: "Check the signed booking" },
  { label: "Sending", stage: "sending", hint: "Send the booking transaction" },
  { label: "Confirmed", stage: "confirmed", hint: "Wait for receipt and booking event" },
] as const;
const order = ["idle", ...steps.map((step) => step.stage), "confirming"];

export function bookingStepStatus(flow: FlowState, stage: string, failedAt = "idle",
  resultVerified = hasBookedEvidence(flow)) {
  if (flow.skipped?.includes(stage as "claim" | "permit")) return "skipped";
  if (flow.step === "confirmed") {
    if (stage === "confirmed") return resultVerified ? "done" : "unknown";
    return "done";
  }
  if (flow.step === "failed") {
    if (flow.hash) return stage === "confirmed" ? "unknown" : "done";
    if (stage === failedAt) return "failed";
    return order.indexOf(stage) < order.indexOf(failedAt) ? "done" : "idle";
  }
  if (flow.step === "confirming") return stage === "confirmed" ? "active" : "done";
  if (stage === "confirmed") return "idle";
  const current = order.indexOf(flow.step);
  const target = order.indexOf(stage);
  if (current > target) return "done";
  return current === target ? "active" : "idle";
}

function stepHint(stage: string, state: string, flow: FlowState, fallback: string) {
  if (state === "skipped") return stage === "claim" ? "Skipped — you already had tokens"
    : "Skipped — approval wasn't needed";
  if (state === "failed") return "Stopped here";
  if (state === "unknown") return "Result not verified";
  if (state === "done") {
    const done: Record<string, string> = {
      verifyingOffer: "Offer checked", ensuringSessionKey: "Session ready",
      claim: flow.hash && !flow.skipped ? "Tokens added or already available" : "Demo tokens added",
      permit: flow.hash && !flow.skipped ? "Authorized or already approved" : "Deposit authorized",
      bookIntent: flow.step === "preflight" ? "Signed — booking not sent yet" : "Signed",
      sending: "Sent", confirmed: flow.evidence?.blockNumber
        ? `Confirmed in block ${flow.evidence.blockNumber}` : "Receipt and booking event verified",
    };
    return done[stage] ?? fallback;
  }
  if (stage === "confirmed" && state === "active") return "Waiting for receipt and booking event";
  return fallback;
}

function progressText(flow: FlowState, checks: OfferCheck[], failedAt: string, resultVerified: boolean) {
  if (flow.step === "failed") return flow.hash ? "Confirmation unknown" : failedAt === "idle"
    ? "Booking stopped before sending" : `Booking stopped at ${
      steps.find((step) => step.stage === failedAt)?.label ?? "offer checks"}`;
  if (flow.step === "confirmed") return resultVerified ? "Booking confirmed" : "Confirmation unknown";
  if (flow.step === "confirming") return "Sent — waiting for receipt";
  if (flow.step === "sending") return flow.hash ? "Sent — waiting for receipt" : "Sending transaction";
  const active = steps.find((step) => step.stage === flow.step);
  if (active) return `${active.label}: in progress`;
  return checks.some((check) => check.status === "checking")
    ? "Checking offer" : "Ready to confirm booking";
}

export function BookingProgress({ flow, checks, failedAt = "idle", resultVerified = hasBookedEvidence(flow) }: {
  flow: FlowState; checks: OfferCheck[]; failedAt?: string; resultVerified?: boolean;
}) {
  return <>
    <h2>Booking progress</h2>
    <p className="muted">Follow each step as your booking moves forward.</p>
    <p className="confirm-live-status">{progressText(flow, checks, failedAt, resultVerified)}</p>
    {flow.hash && flow.step !== "failed" && <p className="confirm-transaction">
      Transaction: <code>{flow.hash}</code> ·{" "}<a href={`${config.explorerUrl}/tx/${flow.hash}`}
        target="_blank" rel="noopener noreferrer">View on Pharosscan</a>
    </p>}
    <ol className="confirm-steps">
      {steps.map((step, index) => {
        const state = bookingStepStatus(flow, step.stage, failedAt, resultVerified);
        const hint = stepHint(step.stage, state, flow, step.hint);
        const stateName = state === "done" ? "Completed" : state === "skipped" ? "Skipped"
          : state === "failed" ? "Failed" : state === "unknown" ? "Unknown"
            : state === "active" ? "In progress" : "Not started";
        return <li key={step.stage} className={`confirm-step is-${state}`} data-step-state={state}
          aria-current={state === "active" ? "step" : undefined}>
          <span className="step-mark" role="img" aria-label={`${step.label}: ${stateName}`}>
            {state === "done" ? <Check size={15} aria-hidden="true" />
              : state === "skipped" ? <Minus size={15} aria-hidden="true" />
                : state === "failed" || state === "unknown"
                  ? <CircleAlert size={15} aria-hidden="true" /> : index + 1}</span>
          <span><strong>{step.label}</strong><small>{hint}</small></span>
        </li>;
      })}
    </ol>
  </>;
}
