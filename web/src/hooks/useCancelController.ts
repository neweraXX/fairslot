import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { pendingCancelKey, resumeCancel, runCancel } from "../lib/flows/cancel";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

function readPending(owner?: Address, bookingId?: Hex | null): string | null | undefined {
  if (!bookingId || !owner) return null;
  try { return createLiveFlowDependencies(() => null).storage.get(pendingCancelKey(owner, bookingId)); }
  catch { return undefined; }
}

function broadcastTime(saved: string | null | undefined): number | null {
  if (!saved) return null;
  try { return (JSON.parse(saved) as { broadcastAt?: number }).broadcastAt ?? null; }
  catch { return null; }
}

function useCancelRecovery(identity: string, bookingId: Hex | null, owner: Address | undefined,
  resumedKey: { current: string }, setFlow: Dispatch<SetStateAction<FlowState>>,
  setRequestedAt: Dispatch<SetStateAction<number | null>>, checkStatus: () => Promise<void>) {
  useEffect(() => {
    if (bookingId && resumedKey.current && resumedKey.current !== identity) {
      setFlow({ step: "idle" });
      setRequestedAt(null);
    }
    resumedKey.current = identity;
    if (!bookingId || !owner) return;
    const saved = readPending(owner, bookingId);
    if (saved) {
      setRequestedAt(broadcastTime(saved));
      void checkStatus();
    }
  }, [identity]);
}

export function useCancelController(
  route: Route, wallet: WalletConnection | null, record: BookingRecord | null,
  setFlow: Dispatch<SetStateAction<FlowState>>, onCancelled: () => void,
) {
  const active = useRef("");
  const resumedKey = useRef("");
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const bookingId = route.name === "booking" ? route.id as Hex : null;
  const owner = record?.owner;
  const identity = `${bookingId ?? ""}:${owner?.toLowerCase() ?? ""}:${wallet?.address.toLowerCase() ?? ""}`;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const emit = (next: FlowState) => {
    if (currentIdentity.current !== identity) return;
    if (next.step === "confirming" && bookingId && owner)
      setRequestedAt(broadcastTime(readPending(owner, bookingId)));
    setFlow(next);
    if (next.step === "confirmed") onCancelled();
  };
  const checkStatus = async () => {
    if (!bookingId || !owner || active.current === identity) return;
    if (!readPending(owner, bookingId)) return;
    const deps = createLiveFlowDependencies(() => wallet?.signer ?? null);
    active.current = identity;
    try {
      await resumeCancel(deps, { bookingId, owner }, emit);
    } finally {
      if (active.current === identity) active.current = "";
    }
  };
  useCancelRecovery(identity, bookingId, owner, resumedKey, setFlow, setRequestedAt, checkStatus);
  const run = async () => {
    if (!wallet || !bookingId || !record || active.current === identity) return;
    const saved = readPending(owner, bookingId);
    if (saved === undefined) {
      emit({ step: "failed", reason: "PreflightBlocked", message: "Session storage unavailable. Try again." });
      return;
    }
    if (saved) {
      await checkStatus();
      return;
    }
    const deps = createLiveFlowDependencies(() => wallet.signer);
    active.current = identity;
    try {
      const key = getSessionKey();
      if (!key) {
        emit({ step: "failed", reason: "PreflightBlocked", message: "Session storage unavailable. Try again." });
        return;
      }
      await runCancel(deps, {
        bookingId, owner: wallet.signer, sessionKey: privateKeyToAccount(key),
        sponsor: config.customerSponsor, record,
      }, emit);
    } finally {
      if (active.current === identity) active.current = "";
    }
  };
  return { run, checkStatus, requestedAt };
}
