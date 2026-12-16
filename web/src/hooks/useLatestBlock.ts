import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { createLiveFlowDependencies } from "../lib/flows/live";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

const bookingStates = [
  "NONE",
  "FUNDED",
  "CUSTOMER_CANCELLED",
  "SHOP_CANCELLED",
  "SETTLED",
];

export function useLatestBlock(
  route: Route,
  wallet: WalletConnection | null,
) {
  const [state, setState] = useState("unknown");
  const [record, setRecord] = useState<BookingRecord | null>(null);
  const [timestamp, setTimestamp] = useState<bigint | null>(null);
  const [blockNumber, setBlockNumber] = useState<bigint | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (route.name !== "booking") return;
    let cancelled = false;
    const deps = createLiveFlowDependencies(() => wallet?.signer ?? null);
    void Promise.all([
      deps.rpc.readBooking(route.id as Hex),
      deps.rpc.latestBlock(),
    ])
      .then(([booking, block]) => {
        if (cancelled) return;
        setRecord(booking);
        setTimestamp(block.timestamp);
        setBlockNumber(block.number);
        setState(bookingStates[booking.state] ?? "unknown");
      })
      .catch(() => {
        if (cancelled) return;
        setRecord(null);
        setTimestamp(null);
        setBlockNumber(null);
        setState("unknown");
      });
    return () => {
      cancelled = true;
    };
  }, [route, wallet, revision]);

  return { state, record, timestamp, blockNumber, setState, setRecord,
    refresh: () => setRevision((value) => value + 1) };
}
