import type { FlowState } from "../lib/flows/types";

function hasVerifiedEvent(flow: FlowState, eventName: string): boolean {
  const evidence = flow.evidence;
  return flow.step === "confirmed" && evidence?.status === 1 &&
    evidence.validity === "VALID" && evidence.eventStatus === "MATCHED" &&
    !!evidence.events?.some((event) => event.name === eventName);
}

export function hasBookedEvidence(flow: FlowState): boolean {
  return hasVerifiedEvent(flow, "Booked");
}

/** A cancellation counts as confirmed only with verified evidence that carries a CustomerCancelled event. */
export function hasCancelledEvidence(flow: FlowState): boolean {
  return hasVerifiedEvent(flow, "CustomerCancelled");
}

/** A rating counts as confirmed only with verified evidence that carries a Rated event. */
export function hasRatedEvidence(flow: FlowState): boolean {
  return hasVerifiedEvent(flow, "Rated");
}
