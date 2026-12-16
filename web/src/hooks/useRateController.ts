import { useEffect, useRef, useState } from "react";
import type { Address, Hex, LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { TypedSigner } from "@sdk/signer";
import { getSessionKey } from "../lib/sessionKey";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { pendingRateKey, runRate } from "../lib/flows/rate";
import type { BookingRecord, FlowState, RateInput } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

const idle: FlowState = { step: "idle" };

function pendingStars(raw: string): number | null {
  try {
    const stars = (JSON.parse(raw) as { stars?: number }).stars;
    return stars && stars >= 1 && stars <= 5 ? stars : null;
  } catch { return null; }
}

function retrySeconds(message?: string): number {
  const parsed = Number(message?.match(/retry.after[:=\s]+(\d+)/i)?.[1] ?? 5);
  return Math.min(30, Math.max(1, parsed));
}

function pendingInput(bookingId: Hex, owner: Address): RateInput {
  // runRate's pending branch only reads the saved hash; these signers are never called.
  return { bookingId, owner: { address: owner } as TypedSigner,
    sessionKey: {} as LocalAccount, stars: 0 };
}

export function useRateController(route: Route, wallet: WalletConnection | null,
  record: BookingRecord | null, refresh: () => void) {
  const [flow, setFlow] = useState<FlowState>(idle);
  const [selection, setSelection] = useState({ stars: 0, comment: "" });
  const active = useRef(false);
  const retries = useRef(0);
  const resumed = useRef("");
  const bookingId = route.name === "booking" ? route.id as Hex : null;
  const owner = record?.owner;
  const saved = () => bookingId && owner
    ? createLiveFlowDependencies(() => null).storage.get(pendingRateKey(owner, bookingId)) : null;
  const emit = (next: FlowState) => {
    setFlow(next.reason === "RelayBusy" && retries.current >= 3
      ? { ...next, message: "RelayBusy: automatic retry limit reached" } : next);
    if (next.step === "confirmed" || next.reason === "AlreadyRated") refresh();
  };
  const checkStatus = async () => {
    const pending = saved();
    if (!bookingId || !owner || active.current || !pending) return;
    active.current = true;
    try {
      const stars = pendingStars(pending);
      if (stars) setSelection((value) => ({ ...value, stars }));
      await runRate(createLiveFlowDependencies(() => wallet?.signer ?? null),
        pendingInput(bookingId, owner), emit);
    } finally { active.current = false; }
  };
  useEffect(() => {
    if (!bookingId || !owner) return;
    const key = pendingRateKey(owner, bookingId);
    if (resumed.current === key) return;
    if (resumed.current) {
      setFlow(idle);
      setSelection({ stars: 0, comment: "" });
      retries.current = 0;
    }
    resumed.current = key;
    if (saved()) void checkStatus();
  }, [bookingId, owner]);
  const run = async (stars = selection.stars, comment = selection.comment) => {
    if (!wallet || !bookingId || !record || active.current || saved()) return;
    active.current = true;
    try {
      const key = getSessionKey();
      if (!key) { emit({ step: "failed", reason: "UNKNOWN", message: "Session storage unavailable" }); return; }
      setSelection({ stars, comment });
      await runRate(createLiveFlowDependencies(() => wallet.signer), {
        bookingId, owner: wallet.signer, sessionKey: privateKeyToAccount(key), stars, comment,
      }, emit);
    } finally { active.current = false; }
  };
  useEffect(() => {
    if (flow.step !== "failed" || flow.reason !== "RelayBusy" || flow.hash || retries.current >= 3) return;
    const seconds = retrySeconds(flow.message);
    const timer = window.setTimeout(() => { retries.current += 1; void run(); }, seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [flow]);
  return { flow, run, checkStatus, selection, setSelection };
}
