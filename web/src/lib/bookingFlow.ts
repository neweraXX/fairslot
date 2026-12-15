import type { Hex } from "viem";
export type BookingStep =
  | "idle"
  | "verifyingOffer"
  | "ensuringSessionKey"
  | "claim"
  | "permit"
  | "bookIntent"
  | "preflight"
  | "sending"
  | "confirming"
  | "confirmed"
  | "failed";
export type BookingFailure =
  | "UserRejected"
  | "Unauthorized"
  | "ChainNotAdded"
  | "RelayBusy"
  | "PreflightBlocked"
  | "SPONSOR_DECLINED"
  | "APPROVED_APP_REVERT"
  | "TIMEOUT"
  | "UNKNOWN"
  | "OfferExpired"
  | "SlotTaken"
  | "AccountChanged";
export type FlowState = {
  step: BookingStep;
  selectedOffer?: string;
  hash?: Hex;
  reason?: BookingFailure;
  message?: string;
  bookingId?: Hex;
};
export type FlowEvent =
  | { type: "START" }
  | { type: "OFFER_VALID" }
  | { type: "KEY_READY" }
  | { type: "CLAIM_REQUIRED" }
  | { type: "CLAIMED" }
  | { type: "PERMIT_SIGNED" }
  | { type: "INTENT_SIGNED" }
  | { type: "PREFLIGHT_OK" }
  | { type: "BROADCAST"; hash: Hex }
  | { type: "RECEIPT_MATCHED"; bookingId: Hex }
  | { type: "FAIL"; reason: BookingFailure; message?: string };
export function bookingFlow(state: FlowState, event: FlowEvent): FlowState {
  if (event.type === "FAIL")
    return {
      ...state,
      step: "failed",
      reason: event.reason,
      message: event.message,
    };
  if (event.type === "START" && state.step === "idle")
    return { ...state, step: "verifyingOffer" };
  if (event.type === "OFFER_VALID" && state.step === "verifyingOffer")
    return { ...state, step: "ensuringSessionKey" };
  if (event.type === "KEY_READY" && state.step === "ensuringSessionKey")
    return { ...state, step: "claim" };
  if (event.type === "CLAIM_REQUIRED" && state.step === "claim")
    return { ...state, step: "claim" };
  if (event.type === "CLAIMED" && state.step === "claim")
    return { ...state, step: "permit" };
  if (event.type === "PERMIT_SIGNED" && state.step === "permit")
    return { ...state, step: "bookIntent" };
  if (event.type === "INTENT_SIGNED" && state.step === "bookIntent")
    return { ...state, step: "preflight" };
  if (event.type === "PREFLIGHT_OK" && state.step === "preflight")
    return { ...state, step: "sending" };
  if (event.type === "BROADCAST" && state.step === "sending")
    return { ...state, step: "confirming", hash: event.hash };
  if (event.type === "RECEIPT_MATCHED" && state.step === "confirming")
    return { ...state, step: "confirmed", bookingId: event.bookingId };
  return state;
}
export function cancelFlow(input: {
  state: "FUNDED" | "CANCELLED" | "SHOP_CANCELLED" | "SETTLED";
  owner: string;
  currentOwner?: string;
  now: bigint;
  cancelBy: bigint;
}) {
  return (
    input.state === "FUNDED" &&
    !!input.currentOwner &&
    input.owner.toLowerCase() === input.currentOwner.toLowerCase() &&
    input.now < input.cancelBy
  );
}
