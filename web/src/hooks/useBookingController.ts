import { useState } from "react";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { readPendingBooking, runBooking } from "../lib/flows/booking";
import type { FlowState, StoredPendingBooking } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Slot } from "../ui/format";
import { usePendingBooking } from "./usePendingBooking";

export function useBookingController(
  wallet: WalletConnection | null,
  onConfirmed: (bookingId: `0x${string}`) => Promise<void>,
) {
  const [selected, setSelected] = useState<Slot | null>(null);
  const [flow, setFlow] = useState<FlowState>({ step: "idle" });
  const { pending, busy, checkStatus } = usePendingBooking(onConfirmed, setSelected, setFlow);

  const run = async () => {
    if (!wallet || !selected?.offer || !selected.signature || busy.current || pending.current) return;
    let deps;
    try {
      deps = createLiveFlowDependencies(() => wallet.signer);
      // Only an unresolved send is resumed. A completed record of the same offer belongs to an earlier
      // booking (the slot reopens under the same offerId after a cancel) and must not be shown as this one.
      pending.current = readPendingBooking(deps.storage, wallet.address, selected.offer.offerId) ?? null;
    } catch {
      setFlow({ step: "failed", reason: "PreflightBlocked",
        message: "Session storage is unavailable. Please enable it and try again." });
      return;
    }
    if (pending.current) {
      setFlow({ step: "confirming", hash: pending.current.hash,
        owner: pending.current.owner, skipped: pending.current.skipped });
      await checkStatus();
      return;
    }
    busy.current = true;
    const key = getSessionKey();
    if (!key) {
      setFlow({ step: "failed", reason: "PreflightBlocked",
        message: "Session storage is unavailable. Please enable it and try again." });
      busy.current = false;
      return;
    }
    try {
      setFlow({ step: "verifyingOffer" });
      const sessionKey = privateKeyToAccount(key);
      const result = await runBooking(deps, {
        offer: selected.offer, shopSignature: selected.signature, owner: wallet.signer,
        sessionKey, sponsor: config.customerSponsor,
      }, setFlow);
      if (result.step === "confirmed" && result.bookingId) await onConfirmed(result.bookingId);
      if (result.step === "failed" && result.hash && result.receiptStatus !== "reverted") {
        const fallback: StoredPendingBooking = {
          hash: result.hash, owner: wallet.signer.address, offer: selected.offer,
          shopSignature: selected.signature, sessionAddress: sessionKey.address,
          broadcastAt: Date.now(), skipped: result.skipped,
        };
        try {
          pending.current = readPendingBooking(deps.storage, wallet.address, selected.offer.offerId)
            ?? fallback;
        } catch { pending.current = fallback; }
        setFlow({ ...result, owner: pending.current.owner, skipped: pending.current.skipped });
      }
    } finally { busy.current = false; }
  };

  return { selected, setSelected, flow, setFlow, run, checkStatus };
}
