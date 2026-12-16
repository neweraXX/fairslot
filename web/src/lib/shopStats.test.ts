import { describe, expect, it } from "vitest";
import { config } from "../config";
import { dedupeLogs, rangesAfter, summarizeEvents, validSnapshot } from "./shopStats";
import type { Address } from "viem";

const shop = "0x39C0e1BAF36E4d36c3f4c48C066622754c350a66" as Address;
const other = "0x0000000000000000000000000000000000000001" as Address;
const event = (eventName: string, args: Record<string, unknown>) => ({ eventName, args });
const booked = (id = "a", deposit = 5_000_000n, address: Address = shop) =>
  event("Booked", { bookingId: id, deposit, shop: address });
const cancel = (id = "a") => event("CustomerCancelled", { bookingId: id });
const shopCancel = (id = "a") => event("ShopCancelled", { bookingId: id, shop });
const settle = (id = "a", shopAmount = 4_850_000n, fee = 150_000n) =>
  event("Settled", { bookingId: id, shop, shopAmount, fee });
const rate = (stars: number, address: Address = shop, id = `r${Math.random()}`, shopCancelled = false) =>
  event("Rated", { bookingId: id, shop: address, stars, shopCancelled });
const withdraw = (amount: bigint, address: Address = shop) =>
  event("Withdrawn", { shop: address, amount });
const stats = (events: ReturnType<typeof event>[]) => summarizeEvents(events, 34300000n, shop);

describe("shop event accounting", () => {
  it("keeps zero reviews distinct from an unknown average", () => {
    expect(stats([]).reviews).toBe(0);
    expect(stats([]).average).toBeNull();
  });
  it("records the scanned block", () => {
    expect(stats([]).syncedTo).toBe(34300000n);
  });
  it("counts a new deposit as held", () => {
    expect(stats([booked()]).held).toBe(5_000_000n);
  });
  it("counts only this shop's bookings", () => {
    expect(stats([booked("a"), booked("b", 5_000_000n, other)]).bookings).toBe(1);
  });
  it("sums multiple outstanding deposits", () => {
    expect(stats([booked("a"), booked("b", 7_000_000n)]).held).toBe(12_000_000n);
  });
  it("refunds the original deposit on customer cancellation", () => {
    const result = stats([booked(), cancel()]);
    expect([result.held, result.refunded, result.customerCancellations]).toEqual([0n, 5_000_000n, 1]);
  });
  it("refunds the original deposit on shop cancellation", () => {
    const result = stats([booked(), shopCancel()]);
    expect([result.held, result.refunded, result.shopCancellations]).toEqual([0n, 5_000_000n, 1]);
    expect(result.customerCancellations).toBe(0);
  });
  it("ignores cancellation for another booking", () => {
    expect(stats([booked(), cancel("b")]).refunded).toBe(0n);
  });
  it("does not double count a repeated cancellation log", () => {
    expect(stats([booked(), cancel(), cancel()]).refunded).toBe(5_000_000n);
  });
});

describe("shop settlement and ratings", () => {
  it("settles the whole deposit, including platform fee", () => {
    const result = stats([booked(), settle()]);
    expect([result.held, result.settledToShop, result.platformFees]).toEqual([0n, 4_850_000n, 150_000n]);
  });
  it("keeps withdrawals separate from settlement", () => {
    const result = stats([booked(), settle(), withdraw(4_850_000n)]);
    expect([result.settledToShop, result.withdrawn]).toEqual([4_850_000n, 4_850_000n]);
  });
  it("ignores withdrawals from another shop", () => {
    expect(stats([withdraw(12n, other)]).withdrawn).toBe(0n);
  });
  it("does not settle a refunded booking twice", () => {
    expect(stats([booked(), cancel(), settle()]).settledToShop).toBe(0n);
  });
  it("places a five-star review in the fifth bucket", () => {
    expect(stats([rate(5)]).stars).toEqual([0, 0, 0, 0, 1]);
  });
  it("averages all valid reviews", () => {
    expect(stats([rate(1), rate(5), rate(3)]).average).toBe(3);
  });
  it("ignores out-of-range stars", () => {
    expect(stats([rate(0), rate(6)]).reviews).toBe(0);
  });
  it("ignores another shop's reviews", () => {
    expect(stats([rate(5, other)]).reviews).toBe(0);
  });
  it("keeps cancelled and settled amounts in separate buckets", () => {
    const result = stats([booked("a"), booked("b"), cancel("a"), settle("b")]);
    expect([result.refunded, result.settledToShop + result.platformFees, result.held])
      .toEqual([5_000_000n, 5_000_000n, 0n]);
  });
});

describe("F7 formulas", () => {
  it("does not count a shop cancellation in the customer cancellation rate", () => {
    const result = stats([booked("a"), booked("b"), shopCancel("a"), cancel("b")]);
    expect([result.bookings, result.customerCancellations, result.shopCancellations]).toEqual([2, 1, 1]);
  });
  it("keeps reviews written after a shop cancellation out of the average and the buckets", () => {
    const result = stats([rate(5, shop, "a"), rate(1, shop, "b", true)]);
    expect([result.reviews, result.average, result.reviewsAfterShopCancellation]).toEqual([1, 5, 1]);
    expect(result.stars).toEqual([0, 0, 0, 0, 1]);
  });
  it("counts a repeated Rated log for the same booking once", () => {
    expect(stats([rate(4, shop, "a"), rate(4, shop, "a")]).reviews).toBe(1);
  });
  it("reports the platform fee and the shop share of a settled booking separately", () => {
    const result = stats([booked(), settle("a", 4_850_000n, 150_000n)]);
    expect([result.settledToShop, result.platformFees]).toEqual([4_850_000n, 150_000n]);
  });
  it("sums treasury fee withdrawals on their own", () => {
    const result = stats([event("FeesWithdrawn", { treasury: other, amount: 150_000n })]);
    expect([result.feesWithdrawn, result.withdrawn]).toEqual([150_000n, 0n]);
  });
  it("counts a duplicated Booked log once", () => {
    expect(stats([booked(), booked()]).bookings).toBe(1);
  });
});

describe("dedupeLogs", () => {
  it("drops a repeated transaction hash and log index but keeps distinct logs", () => {
    const hash = `0x${"ab".repeat(32)}` as `0x${string}`;
    const logs = [{ transactionHash: hash, logIndex: 1 }, { transactionHash: hash, logIndex: 1 },
      { transactionHash: hash, logIndex: 2 }];
    expect(dedupeLogs(logs)).toHaveLength(2);
  });
  it("keeps logs that have no position information", () => {
    expect(dedupeLogs([{}, {}])).toHaveLength(2);
  });
});

describe("snapshot of the Book logs", () => {
  const good = { schemaVersion: 1, chainId: 688689, book: config.book, deployBlock: 1, syncedTo: 10, logs: [] };
  it("accepts a snapshot of this chain and this Book", () => {
    expect(validSnapshot(good, config.book)).not.toBeNull();
  });
  it("rejects another contract, another chain, another version and malformed content", () => {
    expect(validSnapshot({ ...good, book: other }, config.book)).toBeNull();
    expect(validSnapshot({ ...good, chainId: 1 }, config.book)).toBeNull();
    expect(validSnapshot({ ...good, schemaVersion: 2 }, config.book)).toBeNull();
    expect(validSnapshot({ ...good, logs: "no" }, config.book)).toBeNull();
    expect(validSnapshot(null, config.book)).toBeNull();
  });
  it("scans only the blocks after the snapshot, in ranges of at most 1,000 blocks", () => {
    expect(rangesAfter(99n, 2_300n)).toEqual([
      { fromBlock: 100n, toBlock: 1_099n }, { fromBlock: 1_100n, toBlock: 2_099n },
      { fromBlock: 2_100n, toBlock: 2_300n },
    ]);
  });
  it("has nothing to scan when the snapshot is already at the latest block", () => {
    expect(rangesAfter(500n, 500n)).toEqual([]);
    expect(rangesAfter(600n, 500n)).toEqual([]);
  });
  it("ends the last range exactly on the latest block", () => {
    const ranges = rangesAfter(0n, 1_000n);
    expect(ranges).toEqual([{ fromBlock: 1n, toBlock: 1_000n }]);
  });
});
