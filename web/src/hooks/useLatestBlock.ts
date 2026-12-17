import { useEffect, useState } from "react";
import type { Hex } from "viem";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import { config } from "../config";
import { publicClient } from "../lib/chain";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Route } from "../router";

const bookingStates = ["NONE", "FUNDED", "CUSTOMER_CANCELLED", "SHOP_CANCELLED", "SETTLED"];
const readTimes = new WeakMap<BookingRecord, number>();
export const bookingReadAt = (record: BookingRecord | null) => record ? readTimes.get(record) : undefined;

type Reading = {
  id: string; state: string; record: BookingRecord | null;
  timestamp: bigint | null; blockNumber: bigint | null;
};

function normalizeBooking(result: unknown): BookingRecord {
  const row = Array.isArray(result) ? {
    state: result[0], owner: result[1], shop: result[2], end: result[5],
    cancelBy: result[6], deposit: result[7], rated: result[9],
  } : result as Record<string, unknown>;
  return {
    state: Number(row.state), owner: row.owner as BookingRecord["owner"],
    shop: row.shop as BookingRecord["shop"], end: BigInt(row.end as bigint),
    cancelBy: BigInt(row.cancelBy as bigint), amount: BigInt(row.deposit as bigint),
    rated: Boolean(row.rated),
  };
}

export function useLatestBlock(route: Route, _wallet: WalletConnection | null) {
  const id = route.name === "booking" ? route.id : "";
  const [reading, setReading] = useState<Reading | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    // Keep the previous record of the same booking while re-reading, so owner/identity do not
    // flicker and flow recovery (cancel confirmation) is not reset by a refresh.
    setReading((value) => value?.id === id ? { ...value, state: "loading" }
      : { id, state: "loading", record: null, timestamp: null, blockNumber: null });
    void (async () => {
      try {
        const block = await publicClient.getBlock({ blockTag: "latest" });
        const raw = await publicClient.readContract({
          address: config.book, abi: bookAbi, functionName: "bookings", args: [id as Hex],
          blockNumber: block.number,
        });
        if (cancelled) return;
        const record = normalizeBooking(raw);
        if (record.state !== 0) readTimes.set(record, Date.now());
        setReading({ id, state: bookingStates[record.state] ?? "unknown",
          record: record.state === 0 ? null : record,
          timestamp: block.timestamp, blockNumber: block.number });
      } catch {
        if (!cancelled) setReading({ id, state: "error", record: null,
          timestamp: null, blockNumber: null });
      }
    })();
    return () => { cancelled = true; };
  }, [id, revision]);

  const current = reading?.id === id ? reading : null;
  return {
    state: current?.state ?? "loading", record: current?.record ?? null,
    timestamp: current?.timestamp ?? null, blockNumber: current?.blockNumber ?? null,
    setState: (state: string) => setReading((value) => value?.id === id ? { ...value, state } : value),
    setRecord: (record: BookingRecord | null) => setReading((value) => ({
      id, state: value?.id === id ? value.state : "unknown", record,
      timestamp: null, blockNumber: null,
    })),
    refresh: () => { setRevision((value) => value + 1); },
  };
}
