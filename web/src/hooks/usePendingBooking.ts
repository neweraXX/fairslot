import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hashOffer } from "@sdk/typed";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { readPendingBooking, resumeBooking } from "../lib/flows/booking";
import type { BookingInput, FlowState, StoredPendingBooking } from "../lib/flows/types";
import type { Slot } from "../ui/format";

function pendingSlot(record: StoredPendingBooking): Slot {
  const roomIndex = config.resources.findIndex((resource) =>
    keccak256(toBytes(resource)).toLowerCase() === record.offer.resourceId.toLowerCase());
  return { id: record.offer.resourceId,
    room: roomIndex < 0 ? "unknown" : `Treatment room ${roomIndex + 1}`,
    start: Number(record.offer.start), end: Number(record.offer.end),
    cancelBy: Number(record.offer.cancelBy), offerHash: hashOffer(record.offer),
    offer: record.offer, signature: record.shopSignature };
}

function findPending(): StoredPendingBooking | null {
  const deps = createLiveFlowDependencies(() => null);
  for (let index = 0; index < sessionStorage.length; index += 1) {
    const storageKey = sessionStorage.key(index);
    if (!storageKey?.startsWith("fairslot.pending-booking:")) continue;
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) continue;
    const parsed = JSON.parse(raw) as { owner: string; offer: { offerId: string } };
    return readPendingBooking(deps.storage, parsed.owner, BigInt(parsed.offer.offerId));
  }
  return null;
}

export function usePendingBooking(
  onConfirmed: (bookingId: `0x${string}`) => Promise<void>,
  setSelected: Dispatch<SetStateAction<Slot | null>>,
  setFlow: Dispatch<SetStateAction<FlowState>>,
) {
  const pending = useRef<StoredPendingBooking | null>(null);
  const busy = useRef(false);
  const confirmedCallback = useRef(onConfirmed);
  confirmedCallback.current = onConfirmed;
  const checkStatus = useCallback(async () => {
    const record = pending.current;
    if (!record || busy.current) return;
    busy.current = true;
    try {
      const key = getSessionKey();
      if (!key) return;
      const deps = createLiveFlowDependencies(() => null);
      const input = { offer: record.offer, shopSignature: record.shopSignature,
        owner: { address: record.owner } as BookingInput["owner"],
        sessionKey: privateKeyToAccount(key), sponsor: config.customerSponsor };
      const result = await resumeBooking(deps, input, setFlow);
      if (result.step === "confirmed" && result.bookingId) {
        pending.current = null;
        await confirmedCallback.current(result.bookingId);
      }
    } finally { busy.current = false; }
  }, [setFlow]);
  useEffect(() => {
    if (location.hash !== "#/reserve") return;
    try {
      const record = findPending();
      if (!record) return;
      pending.current = record;
      setSelected(pendingSlot(record));
      setFlow({ step: "confirming", hash: record.hash });
      void checkStatus();
    } catch { /* An invalid pending record must not authorize a new send. */ }
  }, [checkStatus, setSelected, setFlow]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pending.current && location.hash === "#/reserve") void checkStatus();
    }, 10_000);
    return () => clearInterval(timer);
  }, [checkStatus]);
  return { pending, busy, checkStatus };
}
