import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useOffers } from "./useOffers";

const mocks = vi.hoisted(() => ({
  getOffers: vi.fn(),
  latestBlock: vi.fn(),
}));
vi.mock("../lib/relay", () => ({ getOffers: mocks.getOffers }));
vi.mock("../lib/chain", () => ({ latestBlock: mocks.latestBlock }));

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
