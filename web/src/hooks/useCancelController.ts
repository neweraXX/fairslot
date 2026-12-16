import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { pendingCancelKey, resumeCancel, runCancel } from "../lib/flows/cancel";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

export function useCancelController(
  route: Route, wallet: WalletConnection | null, record: BookingRecord | null,
  setFlow: Dispatch<SetStateAction<FlowState>>, onCancelled: () => void,
) {
  const active = useRef(false);
  const resumedKey = useRef("");
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const bookingId = route.name === "booking" ? route.id as Hex : null;
  const owner = record?.owner;
  const emit = (next: FlowState) => {
    if (next.step === "confirming" && bookingId && owner) {
      const saved = createLiveFlowDependencies(() => null).storage.get(pendingCancelKey(owner, bookingId));
      if (saved) {
        try { setRequestedAt((JSON.parse(saved) as { broadcastAt: number }).broadcastAt); }
        catch { setRequestedAt(null); }
      }
    }
    setFlow(next);
    if (next.step === "confirmed") onCancelled();
  };
  const checkStatus = async () => {
    if (!bookingId || !owner || active.current) return;
    active.current = true;
    try {
      const deps = createLiveFlowDependencies(() => wallet?.signer ?? null);
      await resumeCancel(deps, { bookingId, owner }, emit);
    } finally {
      active.current = false;
    }
  };
  useEffect(() => {
    if (!bookingId || !owner) return;
    const key = pendingCancelKey(owner, bookingId);
    if (resumedKey.current === key) return;
    resumedKey.current = key;
    const deps = createLiveFlowDependencies(() => wallet?.signer ?? null);
    const saved = deps.storage.get(key);
    if (saved) {
      try {
        const time = JSON.parse(saved) as { broadcastAt?: number };
        setRequestedAt(time.broadcastAt ?? null);
      } catch { setRequestedAt(null); }
      void checkStatus();
    }
  }, [bookingId, owner]);

  const run = async () => {
    if (!wallet || !bookingId || !record || active.current) return;
    active.current = true;
    try {
      const key = getSessionKey();
      if (!key) {
        emit({ step: "failed", reason: "UNKNOWN", message: "Session storage unavailable" });
        return;
      }
      const deps = createLiveFlowDependencies(() => wallet.signer);
      await runCancel(deps, {
        bookingId, owner: wallet.signer, sessionKey: privateKeyToAccount(key),
        sponsor: config.customerSponsor, record,
      }, emit);
    } finally {
      active.current = false;
    }
  };
  return { run, checkStatus, requestedAt };
}
