import { useState } from "react";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { runBooking } from "../lib/flows/booking";
import type { FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Slot } from "../ui/format";

export function useBookingController(
  wallet: WalletConnection | null,
  onConfirmed: (bookingId: `0x${string}`) => Promise<void>,
) {
  const [selected, setSelected] = useState<Slot | null>(null);
  const [flow, setFlow] = useState<FlowState>({ step: "idle" });

  const run = async () => {
    if (!wallet || !selected?.offer || !selected.signature) return;
    const key = getSessionKey();
    if (!key) {
      setFlow({
        step: "failed",
        reason: "UNKNOWN",
        message: "Session storage unavailable",
      });
      return;
    }
    const deps = createLiveFlowDependencies(() => wallet.signer);
    const result = await runBooking(
      deps,
      {
        offer: selected.offer,
        shopSignature: selected.signature,
        owner: wallet.signer,
        sessionKey: privateKeyToAccount(key),
        sponsor: config.customerSponsor,
      },
      setFlow,
    );
    if (result.step === "confirmed" && result.bookingId) {
      await onConfirmed(result.bookingId);
    }
  };

  return { selected, setSelected, flow, setFlow, run };
}
