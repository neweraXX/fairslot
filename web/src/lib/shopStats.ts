import { decodeEventLog, formatUnits, type Address, type Hex } from "viem";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import { config } from "../config";
import { publicClient } from "./chain";

export interface ShopStats {
  syncedTo: bigint;
  reviews: number;
  stars: number[];
  average: number | null;
  bookings: number;
  cancellations: number;
  held: bigint;
  refunded: bigint;
  settled: bigint;
  withdrawn: bigint;
}

type EventRow = { eventName: string; args: Record<string, unknown> };
type LogRow = { address: Address; data: Hex; topics: readonly Hex[] };

export function summarizeEvents(events: EventRow[], syncedTo: bigint, shop: Address): ShopStats {
  const result: ShopStats = { syncedTo, reviews: 0, stars: [0, 0, 0, 0, 0], average: null,
    bookings: 0, cancellations: 0, held: 0n, refunded: 0n, settled: 0n, withdrawn: 0n };
  const deposits = new Map<string, bigint>();
  const finished = new Set<string>();
  let starTotal = 0;
  for (const { eventName, args } of events) {
    const id = String(args.bookingId ?? "").toLowerCase();
    if (eventName === "Booked" && eq(args.shop, shop)) {
      const amount = BigInt(String(args.deposit));
      deposits.set(id, amount);
      result.bookings += 1;
      result.held += amount;
    }
    if ((eventName === "CustomerCancelled" || eventName === "ShopCancelled") &&
      deposits.has(id) && !finished.has(id)) {
      result.cancellations += 1;
      result.refunded += deposits.get(id)!;
      result.held -= deposits.get(id)!;
      finished.add(id);
    }
    if (eventName === "Settled" && deposits.has(id) && !finished.has(id)) {
      result.settled += BigInt(String(args.shopAmount)) + BigInt(String(args.fee));
      result.held -= deposits.get(id)!;
      finished.add(id);
    }
    if (eventName === "Withdrawn" && eq(args.shop, shop)) {
      result.withdrawn += BigInt(String(args.amount));
    }
    if (eventName === "Rated" && eq(args.shop, shop)) {
      const stars = Number(args.stars);
      if (Number.isInteger(stars) && stars >= 1 && stars <= 5) {
        result.stars[stars - 1] += 1;
        result.reviews += 1;
        starTotal += stars;
      }
    }
  }
  result.average = result.reviews === 0 ? null : starTotal / result.reviews;
  return result;
}

const eq = (value: unknown, address: Address) =>
  typeof value === "string" && value.toLowerCase() === address.toLowerCase();

export function decodeBookLog(log: LogRow): EventRow | null {
  if (!eq(log.address, config.book)) return null;
  try {
    const decoded = decodeEventLog({ abi: bookAbi, data: log.data,
      topics: log.topics as [Hex, ...Hex[]], strict: false });
    return { eventName: decoded.eventName ?? "", args: decoded.args as unknown as Record<string, unknown> };
  } catch {
    return null;
  }
}

async function deploymentBlock(latest: bigint): Promise<bigint> {
  let low = 0n;
  let high = latest;
  while (low < high) {
    const mid = (low + high) / 2n;
    const code = await publicClient.getBytecode({ address: config.book, blockNumber: mid });
    if (code && code !== "0x") high = mid;
    else low = mid + 1n;
  }
  return low;
}

export async function readShopStats(onProgress?: (scanned: bigint, latest: bigint) => void): Promise<ShopStats> {
  const latest = await publicClient.getBlockNumber();
  const from = config.deployBlock ?? await deploymentBlock(latest);
  const events: EventRow[] = [];
  for (let start = from; start <= latest; start += 8_000n) {
    const ranges = [0n, 1_000n, 2_000n, 3_000n, 4_000n, 5_000n, 6_000n, 7_000n].map((offset) => ({
      fromBlock: start + offset,
      toBlock: start + offset + 999n < latest ? start + offset + 999n : latest,
    })).filter((range) => range.fromBlock <= latest);
    const batches = await Promise.all(ranges.map((range) =>
      publicClient.getLogs({ address: config.book, ...range })));
    for (const logs of batches) {
      for (const log of logs) {
        const decoded = decodeBookLog(log);
        if (decoded) events.push(decoded);
      }
    }
    onProgress?.(ranges[ranges.length - 1]!.toBlock, latest);
  }
  return summarizeEvents(events, latest, config.statsShopAddress);
}

export const susd = (amount: bigint) => `${formatUnits(amount, 6)} sUSD`;
