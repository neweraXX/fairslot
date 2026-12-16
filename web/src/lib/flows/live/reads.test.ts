import { afterEach, describe, expect, it, vi } from "vitest";
import { readRatedStars } from "./reads";

const getLogs = vi.hoisted(() => vi.fn());
vi.mock("../../chain", () => ({ publicClient: { getLogs }, rpc: {} }));
const id = `0x${"b".repeat(64)}` as const;
afterEach(() => getLogs.mockReset());

describe("Rated event read", () => {
  it("filters by booking ID and returns real stars", async () => {
    getLogs.mockResolvedValueOnce([{ args: { stars: 4 } }]);
    expect(await readRatedStars(id, 100n)).toBe(4);
    expect(getLogs).toHaveBeenCalledWith(expect.objectContaining({
      args: { bookingId: id }, fromBlock: 0n, toBlock: 100n,
    }));
  });
  it("keeps stars unknown when no matching event exists", async () => {
    getLogs.mockResolvedValueOnce([]);
    expect(await readRatedStars(id, 100n)).toBeNull();
  });
  it("searches earlier blocks for an older rating", async () => {
    getLogs.mockResolvedValueOnce([]).mockResolvedValueOnce([{ args: { stars: 3 } }]);
    expect(await readRatedStars(id, 20_000n)).toBe(3);
    expect(getLogs).toHaveBeenCalledTimes(2);
  });
});
