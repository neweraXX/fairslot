import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import bookAbi from "@sdk/abi/FairSlotBook.json" with { type: "json" };
import { config } from "../config";

const getBlockNumber = vi.fn();
const getLogs = vi.fn();
vi.mock("./chain", () => ({ publicClient: { getBlockNumber, getLogs, getBytecode: vi.fn() } }));
const { readShopStats } = await import("./shopStats");

const shop = config.statsShopAddress;
const owner = "0x0000000000000000000000000000000000000002" as Address;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

function bookedLog(n: number, blockNumber: number) {
  const topics = encodeEventTopics({
    abi: bookAbi, eventName: "Booked", args: { bookingId: id(n), owner, shop },
  } as never);
  const data = encodeAbiParameters(
    [{ type: "bytes32" }, { type: "uint64" }, { type: "uint64" }, { type: "uint256" },
      { type: "uint16" }, { type: "address" }],
    [id(0), 1n, 2n, 5_000_000n, 300, owner]);
  return { transactionHash: id(900 + n), logIndex: 0, blockNumber, address: config.book, topics, data };
}
function cancelledLog(n: number, blockNumber: number) {
  const topics = encodeEventTopics({
    abi: bookAbi, eventName: "CustomerCancelled", args: { bookingId: id(n), owner },
  } as never);
  const row = { transactionHash: id(800 + n), logIndex: 0, blockNumber, address: config.book };
  return { ...row, topics, data: "0x" as Hex };
}
const snapshot = (logs: unknown[]) => ({
  schemaVersion: 1, chainId: 688689, book: config.book, deployBlock: 100, syncedTo: 5_000,
  generatedAt: "2026-12-16", logs,
});
function serve(body: unknown, ok = true) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));
}

afterEach(() => {
  vi.unstubAllGlobals();
  getBlockNumber.mockReset();
  getLogs.mockReset();
});

describe("readShopStats with a snapshot", () => {
  it("uses the snapshot logs and scans only the blocks after it", async () => {
    serve(snapshot([bookedLog(1, 4_000), bookedLog(2, 4_500)]));
    getBlockNumber.mockResolvedValue(6_500n);
    getLogs.mockResolvedValue([cancelledLog(1, 6_000)]);
    const stats = await readShopStats();
    expect(stats.bookings).toBe(2);
    expect(stats.customerCancellations).toBe(1);
    expect(stats.syncedTo).toBe(6_500n);
    expect(getLogs).toHaveBeenCalledTimes(2);
    expect(getLogs.mock.calls[0]![0]).toMatchObject({ fromBlock: 5_001n, toBlock: 6_000n });
    expect(getLogs.mock.calls[1]![0]).toMatchObject({ fromBlock: 6_001n, toBlock: 6_500n });
  });
  it("makes no RPC log request when the snapshot is already at the latest block", async () => {
    serve(snapshot([bookedLog(1, 4_000)]));
    getBlockNumber.mockResolvedValue(5_000n);
    const stats = await readShopStats();
    expect(stats.bookings).toBe(1);
    expect(getLogs).not.toHaveBeenCalled();
  });
  it("does not count a log twice when the snapshot and the tail both contain it", async () => {
    const log = bookedLog(1, 5_001);
    serve(snapshot([log]));
    getBlockNumber.mockResolvedValue(5_100n);
    getLogs.mockResolvedValue([log]);
    expect((await readShopStats()).bookings).toBe(1);
  });
  it("falls back to scanning from the pinned deploy block when no usable snapshot exists", async () => {
    serve({}, false);
    getBlockNumber.mockResolvedValue(2_300n);
    getLogs.mockResolvedValue([]);
    const stats = await readShopStats();
    expect(stats.bookings).toBe(0);
    expect(getLogs).toHaveBeenCalled();
    expect(getLogs.mock.calls[0]![0].fromBlock).toBeLessThanOrEqual(2_300n);
  });
});
