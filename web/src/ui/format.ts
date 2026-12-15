import type { Address, Hex } from "viem";
import type { BookingRecord } from "../lib/flows/types";

export type Slot = {
  id: string;
  room: string;
  start: number;
  end: number;
  cancelBy: number;
  offerHash: Hex;
  offer?: import("@sdk/typed").Offer;
  signature?: Hex;
};

export const formatTime = (
  time: number,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) => {
  const formatter = new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
    timeZoneName: "shortOffset",
  });
  return `${formatter.format(new Date(time * 1000))} (${zone})`;
};

export const shortValue = (value: string) =>
  `${value.slice(0, 8)}…${value.slice(-6)}`;

export const heldDeposit = (record: BookingRecord | null) =>
  record?.state === 1 ? `${Number(record.amount) / 1_000_000} sUSD` : "unknown";

export function ownerAddress(value: string | undefined): Address | undefined {
  return value as Address | undefined;
}
