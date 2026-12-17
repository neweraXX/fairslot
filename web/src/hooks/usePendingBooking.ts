import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { keccak256, toBytes } from "viem";
import { hashOffer } from "@sdk/typed";
import { config } from "../config";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { readCompletedBooking, readPendingBooking, resumeBooking } from "../lib/flows/booking";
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

function findStored(prefix: string, completed = false): StoredPendingBooking | null {
  const deps = createLiveFlowDependencies(() => null);
  let latest: StoredPendingBooking | null = null;
  for (let index = 0; index < sessionStorage.length; index += 1) {
    const storageKey = sessionStorage.key(index);
    if (!storageKey?.startsWith(prefix)) continue;
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) continue;
    const parsed = JSON.parse(raw) as { owner: string; offer: { offerId: string } };
    const read = completed ? readCompletedBooking : readPendingBooking;
    const record = read(deps.storage, parsed.owner, BigInt(parsed.offer.offerId));
    if (record && (!latest || record.broadcastAt > latest.broadcastAt)) latest = record;
  }
  return latest;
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
      const deps = createLiveFlowDependencies(() => null);
      const input = { offer: record.offer,
        owner: { address: record.owner } as BookingInput["owner"] };
      const result = await resumeBooking(deps, input, setFlow, record);
      if (result.step === "confirmed" && result.bookingId) {
        pending.current = null;
        try { await confirmedCallback.current(result.bookingId); }
        catch { /* A record refresh cannot undo verified chain confirmation. */ }
      }
      if (result.receiptStatus === "reverted") pending.current = null;
    } catch (error) {
      setFlow({ step: "failed", reason: "UNKNOWN", hash: record.hash,
        owner: record.owner, skipped: record.skipped, receiptStatus: "pending",
        message: String(error) });
    } finally { busy.current = false; }
  }, [setFlow]);
  useEffect(() => {
    if (location.hash !== "#/reserve") return;
    try {
      const record = findStored("fairslot.pending-booking:") ??
        findStored("fairslot.completed-booking:", true);
      if (!record) return;
      pending.current = record;
      setSelected(pendingSlot(record));
      setFlow({ step: "confirming", hash: record.hash, owner: record.owner,
        skipped: record.skipped, receiptStatus: "pending" });
      void checkStatus();
    } catch {
      setFlow({ step: "failed", reason: "PreflightBlocked",
        message: "Session storage is unavailable. Please enable it and try again." });
    }
  }, [checkStatus, setSelected, setFlow]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pending.current && location.hash === "#/reserve") void checkStatus();
    }, 10_000);
    return () => clearInterval(timer);
  }, [checkStatus]);
  return { pending, busy, checkStatus };
}
