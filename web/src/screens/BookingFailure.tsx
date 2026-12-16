import { Button } from "../components/ui";
import type { FlowState } from "../lib/flows/types";

function detail(flow: FlowState) {
  if (flow.reason === "UserRejected") return "You declined the signature";
  if (flow.reason === "RelayBusy") return "Setup service busy";
  if (flow.reason === "PreflightBlocked") {
    const cause = flow.message?.replace(/^.*?PreflightBlocked[:\s-]*/i, "").trim();
    return `Transaction blocked before sending: ${cause || "reason unknown"}`;
  }
  if (flow.reason === "TIMEOUT" || flow.reason === "UNKNOWN") return "Confirmation unknown";
  if (flow.reason === "SlotTaken") return "This slot was just taken";
  if (flow.reason === "OfferExpired") return "This offer expired";
  if (flow.reason === "AccountChanged") return "Your wallet changed. Start again.";
  return flow.message ?? "Booking could not continue";
}

function action(flow: FlowState) {
  if (flow.hash) return "Check status";
  if (flow.reason === "UserRejected") return "Sign again";
  if (flow.reason === "TIMEOUT" || flow.reason === "UNKNOWN") return "Check status";
  if (flow.reason === "SlotTaken" || flow.reason === "OfferExpired") return "Pick another time";
  if (flow.reason === "AccountChanged") return "Start again";
  if (flow.reason === "RelayBusy") return "Retry now";
  return "Try again";
}

export function BookingFailure({ flow, countdown, onRetry, onCheck, onPick, onStart }: {
  flow: FlowState; countdown: number | null; onRetry: () => void;
  onCheck: () => void; onPick: () => void; onStart: () => void;
}) {
  if (flow.step !== "failed") return null;
  const callback = flow.hash || flow.reason === "TIMEOUT" || flow.reason === "UNKNOWN" ? onCheck
    : flow.reason === "SlotTaken" || flow.reason === "OfferExpired" ? onPick
      : flow.reason === "AccountChanged" ? onStart : onRetry;
  return <div className="confirm-failure" role="alert">
    <p>{flow.reason === "RelayBusy" && countdown !== null
      ? `Setup service busy, retry in ${countdown} s` : detail(flow)}</p>
    <Button variant="secondary" onClick={callback}>{action(flow)}</Button>
  </div>;
}
