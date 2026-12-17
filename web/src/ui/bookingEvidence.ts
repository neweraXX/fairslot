import type { TxEvidence } from "@sdk/evidence";
import type { FlowState } from "../lib/flows/types";

export type TxKind = "book" | "cancel" | "rate";
export type TxStatus = "pending" | "checking" | "confirmed" | "unknown" | "failed";

interface ExpectedOutcome {
  kind: TxKind;
  hash?: string;
  bookingId?: string;
  owner?: string;
  start?: number;
  end?: number;
}

const eventNames: Record<TxKind, string> = {
  book: "Booked", cancel: "CustomerCancelled", rate: "Rated",
};

/** Shared proof rule for result titles, chips, and live announcements. */
export function isConfirmedOutcome(evidence: TxEvidence | undefined, expected: ExpectedOutcome): boolean {
  if (!evidence || evidence.status !== 1 || evidence.validity !== "VALID" ||
    evidence.eventStatus !== "MATCHED" ||
    (expected.hash && evidence.hash?.toLowerCase() !== expected.hash.toLowerCase())) return false;
  const event = evidence.events?.find((item) => item.name === eventNames[expected.kind] &&
    (!expected.bookingId || String(item.args?.bookingId).toLowerCase() === expected.bookingId.toLowerCase()) &&
    (!expected.owner || String(item.args?.owner).toLowerCase() === expected.owner.toLowerCase()) &&
    (expected.start === undefined || String(item.args?.start) === String(expected.start)) &&
    (expected.end === undefined || String(item.args?.end) === String(expected.end)));
  return !!event;
}

export function outcomeStatus(evidence: TxEvidence | undefined, expected: ExpectedOutcome,
  step?: FlowState["step"], additionalProof = true): TxStatus {
  if (additionalProof && isConfirmedOutcome(evidence, expected)) return "confirmed";
  if (evidence?.status === 0) return "failed";
  if (step === "sending" || step === "confirming") return "pending";
  if (evidence?.status === 1 && evidence.validity === "UNKNOWN") return "checking";
  return "unknown";
}

function flowConfirmed(flow: FlowState, kind: TxKind): boolean {
  return flow.step === "confirmed" && isConfirmedOutcome({
    ...flow.evidence!, hash: flow.evidence?.hash ?? flow.hash,
  } as TxEvidence, {
    kind, hash: flow.hash, bookingId: flow.bookingId,
  });
}

export const hasBookedEvidence = (flow: FlowState) => flowConfirmed(flow, "book");
export const hasCancelledEvidence = (flow: FlowState) => flowConfirmed(flow, "cancel");
export const hasRatedEvidence = (flow: FlowState) => flowConfirmed(flow, "rate");

export function networkFeeCopy(evidence: TxEvidence | undefined, owner?: string): {
  feeLine: string; sponsorLine: string;
} {
  const sponsor = !!owner && !!evidence?.from && !!evidence.payer &&
    evidence.from.toLowerCase() !== owner.toLowerCase() &&
    evidence.payer.toLowerCase() !== owner.toLowerCase();
  const verifiedZero = sponsor && evidence?.status === 1 && evidence.validity === "VALID" &&
    evidence.ownerBalanceBefore !== null && evidence.ownerBalanceAfter !== null &&
    evidence.ownerBalanceBefore === evidence.ownerBalanceAfter &&
    evidence.feeAttribution === "INFERRED_FROM_BALANCE";
  return {
    feeLine: verifiedZero
      ? "Network fee you paid for this transaction: 0 PROS"
      : "Network fee not verified yet",
    sponsorLine: !sponsor ? "Sponsor payment not verified yet"
      : evidence?.feeAttribution === "INFERRED_FROM_BALANCE"
        ? "A sponsor paid the network fee, based on whole-block balance evidence."
        : "A sponsor was designated; its actual fee payment is not fully verified.",
  };
}
