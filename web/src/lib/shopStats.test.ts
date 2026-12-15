import { describe, expect, it } from "vitest";
import { summarizeEvents } from "./shopStats";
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
const rate = (stars: number, address: Address = shop) => event("Rated", { shop: address, stars });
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
    expect([result.held, result.refunded, result.cancellations]).toEqual([0n, 5_000_000n, 1]);
  });
  it("refunds the original deposit on shop cancellation", () => {
    const result = stats([booked(), shopCancel()]);
    expect([result.held, result.refunded, result.cancellations]).toEqual([0n, 5_000_000n, 1]);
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
    expect([result.held, result.settled]).toEqual([0n, 5_000_000n]);
  });
  it("keeps withdrawals separate from settlement", () => {
    const result = stats([booked(), settle(), withdraw(4_850_000n)]);
    expect([result.settled, result.withdrawn]).toEqual([5_000_000n, 4_850_000n]);
  });
  it("ignores withdrawals from another shop", () => {
    expect(stats([withdraw(12n, other)]).withdrawn).toBe(0n);
  });
  it("does not settle a refunded booking twice", () => {
    expect(stats([booked(), cancel(), settle()]).settled).toBe(0n);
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
    expect([result.refunded, result.settled, result.held]).toEqual([5_000_000n, 5_000_000n, 0n]);
  });
});
