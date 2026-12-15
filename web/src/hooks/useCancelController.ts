import type { Dispatch, SetStateAction } from "react";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { runCancel } from "../lib/flows/cancel";
import type { FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

export function useCancelController(
  route: Route,
  wallet: WalletConnection | null,
  setFlow: Dispatch<SetStateAction<FlowState>>,
  onCancelled: () => void,
) {
  return async () => {
    if (!wallet || route.name !== "booking") return;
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
    const bookingId = route.id as Hex;
    const record = await deps.rpc.readBooking(bookingId);
    await runCancel(
      deps,
      {
        bookingId,
        owner: wallet.signer,
        sessionKey: privateKeyToAccount(key),
        sponsor: config.customerSponsor,
        record,
      },
      (next) => {
        setFlow(next);
        if (next.step === "confirmed") onCancelled();
      },
    );
  };
}
