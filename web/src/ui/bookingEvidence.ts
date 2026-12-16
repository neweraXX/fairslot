import type { FlowState } from "../lib/flows/types";

export function hasBookedEvidence(flow: FlowState): boolean {
  const evidence = flow.evidence;
  return flow.step === "confirmed" && evidence?.status === 1 &&
    evidence.validity === "VALID" && evidence.eventStatus === "MATCHED" &&
    !!evidence.events?.some((event) => event.name === "Booked");
}
