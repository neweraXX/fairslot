import { useEffect, useState } from "react";
import { configuredResourceIds, verifyRelayOffer } from "../lib/verifyOffer";
import { hashOffer } from "@sdk/typed";
import type { Slot } from "../ui/format";

export const offerCheckLabels = [
  "Shop signature is valid", "Offer details match the shop",
  "Offer has not expired", "Slot is still open",
] as const;
export type CheckStatus = "checking" | "passed" | "failed" | "checked";
export type OfferCheck = { label: string; status: CheckStatus; detail?: string };

function checksFromErrors(errors: string[]): OfferCheck[] {
  const groups = [
    ["SHOP_SIGNATURE_INVALID", "SHOP_SIGNER_MISMATCH"],
    ["OFFER_SHOP_FIELD_MISMATCH", "OFFER_REVOKED", "RESOURCE_NOT_ALLOWED",
      "INVALID_SLOT_GRID", "DEPOSIT_MISMATCH", "FEE_BPS_MISMATCH", "DISPLAY_MISMATCH"],
    ["OFFER_EXPIRED", "SLOT_STARTED", "CANCEL_DEADLINE_TOO_CLOSE", "CANCEL_AFTER_START"],
    ["SLOT_NOT_AVAILABLE", "HEAD_STALE"],
  ];
  return offerCheckLabels.map((label, index) => {
    const reason = errors.find((error) => groups[index]!.includes(error));
    return { label, status: reason ? "failed" : "passed", detail: reason?.replaceAll("_", " ").toLowerCase() };
  });
}

export function useOfferChecks(
  slot: Slot, watching: boolean, checkOffer = verifyRelayOffer,
): OfferCheck[] {
  const [checks, setChecks] = useState<OfferCheck[]>(() =>
    offerCheckLabels.map((label) => ({ label, status: "checking" })));
  useEffect(() => {
    let live = true;
    if (watching) {
      setChecks(offerCheckLabels.map((label) => ({ label, status: "checked" })));
      return () => { live = false; };
    }
    setChecks(offerCheckLabels.map((label) => ({ label, status: "checking" })));
    if (!slot.offer || !slot.signature) {
      setChecks(checksFromErrors(["SHOP_SIGNATURE_INVALID", "RESOURCE_NOT_ALLOWED"]));
      return () => { live = false; };
    }
    void checkOffer(slot.offer, slot.signature, configuredResourceIds())
      .then((result) => {
        const resource = configuredResourceIds().findIndex((id) =>
          id.toLowerCase() === slot.offer!.resourceId.toLowerCase());
        const displayMismatch = slot.start !== Number(slot.offer!.start)
          || slot.end !== Number(slot.offer!.end)
          || slot.cancelBy !== Number(slot.offer!.cancelBy)
          || slot.offerHash.toLowerCase() !== hashOffer(slot.offer!).toLowerCase()
          || (resource >= 0 && slot.room !== `Treatment room ${resource + 1}`);
        if (live) setChecks(checksFromErrors([
          ...result.errors, ...(result.staleHead ? ["HEAD_STALE"] : []),
          ...(displayMismatch ? ["DISPLAY_MISMATCH"] : []),
        ]));
      })
      .catch(() => {
        if (live) setChecks(offerCheckLabels.map((label) => ({
          label, status: "failed", detail: "Could not verify against the chain",
        })));
      });
    return () => { live = false; };
  }, [slot.offer, slot.signature, watching, checkOffer]);
  return checks;
}
