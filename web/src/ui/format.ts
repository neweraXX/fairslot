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
  headTimestamp?: number;
};

export const slotKey = (slot: Slot) => `${slot.offer?.resourceId ?? slot.id}:${slot.start}`;

export const slotCanReserve = (slot: Slot, now = Date.now() / 1000) =>
  now < slot.cancelBy - 600 && (slot.headTimestamp ?? now) < slot.cancelBy - 600 &&
  (!slot.offer || now < Number(slot.offer.expiry));

export const localTimeZone = () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const short = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value;
  return short === zone ? zone : `${zone.replaceAll("_", " ")} · ${short ?? zone}`;
};

export const shortTime = (time: number) =>
  new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(time * 1000);

export const bookingTime = (time: number) =>
  new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit" }).format(time * 1000);

export const dayLabel = (time: number) => {
  const date = new Date(time * 1000);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const day = new Intl.DateTimeFormat("en", { weekday: "long", month: "short", day: "numeric" }).format(date);
  return sameDay ? `Today · ${day}` : day;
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

function decimalUnits(value: string | bigint | null | undefined, decimals: number): string {
  if (value === null || value === undefined) return "unknown";
  const raw = String(value);
  if (!/^\d+$/.test(raw)) return "unknown";
  const digits = BigInt(raw).toString().padStart(decimals + 1, "0");
  if (decimals === 0) return digits;
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export const formatSusd = (value: string | bigint | null | undefined) =>
  decimalUnits(value, 6);

export const formatPros = (value: string | bigint | null | undefined) =>
  decimalUnits(value, 18);

export const formatWei = (value: string | bigint | null | undefined) => {
  const formatted = decimalUnits(value, 0);
  return formatted === "unknown" ? formatted : `${formatted.replace(/\B(?=(\d{3})+(?!\d))/g, ",")} wei`;
};

export const heldDeposit = (record: BookingRecord | null) =>
  record?.state === 1 ? `${formatSusd(record.amount)} sUSD` : "unknown";

export function ownerAddress(value: string | undefined): Address | undefined {
  return value as Address | undefined;
}
