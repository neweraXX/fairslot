import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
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

function readPending(owner?: Address, bookingId?: Hex | null): string | null | undefined {
  if (!bookingId || !owner) return null;
  try { return createLiveFlowDependencies(() => null).storage.get(pendingRateKey(owner, bookingId)); }
  catch { return undefined; }
}

function rateEmitter(identity: string, currentIdentity: { current: string }, retries: { current: number },
  setFlow: Dispatch<SetStateAction<FlowState>>,
  setSelection: Dispatch<SetStateAction<{ stars: number; comment: string }>>, refresh: () => void) {
  return (next: FlowState) => {
    if (currentIdentity.current !== identity) return;
    setFlow(next.reason === "RelayBusy" && retries.current >= 3
      ? { ...next, message: "RelayBusy: automatic retry limit reached" } : next);
    if (next.step === "confirmed") {
      const rated = next.evidence?.events?.find((event) => event.name === "Rated");
      const stars = Number(rated?.args.stars);
      if (Number.isInteger(stars) && stars >= 1 && stars <= 5)
        setSelection((value) => ({ ...value, stars }));
    }
    if (next.step === "confirmed" || next.reason === "AlreadyRated") refresh();
  };
}

function useRateRetry(flow: FlowState, run: () => Promise<void>, retries: { current: number }) {
  useEffect(() => {
    if (flow.step !== "failed" || flow.reason !== "RelayBusy" || flow.hash || retries.current >= 3) return;
    const seconds = retrySeconds(flow.message);
    const timer = window.setTimeout(() => { retries.current += 1; void run(); }, seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [flow]);
}

export function useRateController(route: Route, wallet: WalletConnection | null,
  record: BookingRecord | null, refresh: () => void) {
  const [flow, setFlow] = useState<FlowState>(idle);
  const [selection, setSelection] = useState({ stars: 0, comment: "" });
  const active = useRef("");
  const retries = useRef(0);
  const resumed = useRef("");
  const bookingId = route.name === "booking" ? route.id as Hex : null;
  const owner = record?.owner;
  const identity = `${bookingId ?? ""}:${owner?.toLowerCase() ?? ""}:${wallet?.address.toLowerCase() ?? ""}`;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const saved = () => readPending(owner, bookingId);
  const emit = rateEmitter(identity, currentIdentity, retries, setFlow, setSelection, refresh);
  const checkStatus = async () => {
    const pending = saved();
    if (!bookingId || !owner || active.current === identity || !pending) return;
    active.current = identity;
    try {
      const stars = pendingStars(pending);
      if (stars) setSelection((value) => ({ ...value, stars }));
      await runRate(createLiveFlowDependencies(() => wallet?.signer ?? null),
        pendingInput(bookingId, owner), emit);
    } finally { if (active.current === identity) active.current = ""; }
  };
  useEffect(() => {
    if (resumed.current && resumed.current !== identity) {
      setFlow(idle);
      setSelection({ stars: 0, comment: "" });
      retries.current = 0;
    }
    resumed.current = identity;
    if (!bookingId || !owner) return;
    if (saved()) void checkStatus();
  }, [identity]);
  const run = async (stars = selection.stars, comment = selection.comment) => {
    if (!wallet || !bookingId || !record || active.current === identity) return;
    const pending = saved();
    if (pending === undefined) {
      emit({ step: "failed", reason: "PreflightBlocked", message: "Session storage unavailable. Try again." });
      return;
    }
    if (pending) { await checkStatus(); return; }
    active.current = identity;
    try {
      const key = getSessionKey();
      if (!key) { emit({ step: "failed", reason: "PreflightBlocked",
        message: "Session storage unavailable. Try again." }); return; }
      setSelection({ stars, comment });
      const deps = createLiveFlowDependencies(() => wallet.signer);
      const prepareRate = deps.rpc.prepareRate;
      deps.rpc.prepareRate = (...args) => {
        emit({ step: "bookIntent" });
        return prepareRate(...args);
      };
      await runRate(deps, {
        bookingId, owner: wallet.signer, sessionKey: privateKeyToAccount(key), stars, comment,
      }, emit);
    } finally { if (active.current === identity) active.current = ""; }
  };
  useRateRetry(flow, run, retries);
  return { flow, run, checkStatus, selection, setSelection };
}
