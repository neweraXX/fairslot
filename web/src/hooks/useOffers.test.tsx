import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useOffers } from "./useOffers";

const mocks = vi.hoisted(() => ({
  getOffers: vi.fn(),
  latestBlock: vi.fn(),
  verifyRelayOffers: vi.fn(),
}));
vi.mock("../lib/relay", () => ({ getOffers: mocks.getOffers }));
vi.mock("../lib/chain", () => ({ latestBlock: mocks.latestBlock }));
vi.mock("@sdk/typed", () => ({ hashOffer: () => "0xhash" }));
vi.mock("../lib/verifyOffer", () => ({
  configuredResourceIds: () => [],
  verifyRelayOffers: mocks.verifyRelayOffers,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("shows a waking attempt and retries /offers after the first failure", async () => {
  mocks.getOffers.mockRejectedValueOnce(new Error("relay asleep"))
    .mockResolvedValue({ offers: [] });
  mocks.latestBlock.mockResolvedValue({ timestamp: BigInt(Math.floor(Date.now() / 1000)) });
  const { result } = renderHook(() => useOffers());
  await waitFor(() => expect(result.current.wakingAttempt).toBe(2));
  expect(result.current.relayError).toBe(false);
  await waitFor(() => expect(result.current.loadingOffers).toBe(false), { timeout: 4000 });
  expect(mocks.getOffers).toHaveBeenCalledTimes(2);
  expect(mocks.getOffers).toHaveBeenCalledWith(1);
  expect(result.current.relayError).toBe(false);
});

it("marks a delayed chain head stale even with a successful offer response", async () => {
  mocks.getOffers.mockResolvedValue({ offers: [] });
  mocks.latestBlock.mockResolvedValue({ timestamp: BigInt(Math.floor(Date.now() / 1000) - 120) });
  const { result } = renderHook(() => useOffers());
  await waitFor(() => expect(result.current.loadingOffers).toBe(false));
  expect(result.current.headStale).toBe(true);
  expect(result.current.relayError).toBe(false);
});

it("shows a recent cached list right away and keeps it when the relay is asleep", async () => {
  const row = {
    offer: { shop: "0x01", resourceId: "0x02", start: "100", end: "130", cancelBy: "50", deposit: "5", offerId: "1", expiry: "999" },
    shopSignature: "0x11",
    resourceName: "room-1",
  };
  localStorage.setItem("fairslot.offers-cache.v1", JSON.stringify({ savedAt: Date.now(), offers: [row] }));
  mocks.getOffers.mockRejectedValue(new Error("relay asleep"));
  mocks.latestBlock.mockResolvedValue({ number: 1n, timestamp: BigInt(Math.floor(Date.now() / 1000)) });
  mocks.verifyRelayOffers.mockResolvedValue([{ errors: [], blockTimestamp: 5n }]);
  const { result } = renderHook(() => useOffers());
  await waitFor(() => expect(result.current.slots).toHaveLength(1));
  expect(result.current.loadingOffers).toBe(false);
  await waitFor(() => expect(mocks.getOffers).toHaveBeenCalledTimes(3), { timeout: 6000 });
  await waitFor(() => expect(result.current.loadingOffers).toBe(false));
  expect(result.current.slots).toHaveLength(1);
  expect(result.current.relayError).toBe(false);
  localStorage.clear();
}, 10_000);
