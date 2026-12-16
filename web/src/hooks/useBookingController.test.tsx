import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { keccak256, toBytes } from "viem";
import { config } from "../config";
import { resumeBooking } from "../lib/flows/booking";
import { useBookingController } from "./useBookingController";

vi.mock("../lib/flows/booking", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/flows/booking")>(),
  resumeBooking: vi.fn(),
}));
vi.mock("../lib/flows/live", () => ({ createLiveFlowDependencies: () => ({
  storage: {
    get: (key: string) => sessionStorage.getItem(key),
    set: (key: string, value: string) => sessionStorage.setItem(key, value),
    remove: (key: string) => sessionStorage.removeItem(key),
  },
}) }));

afterEach(() => { cleanup(); sessionStorage.clear(); vi.clearAllMocks(); location.hash = ""; });

it("restores a pending booking after reload and resumes the saved hash", async () => {
  location.hash = "#/reserve";
  const owner = "0x1111111111111111111111111111111111111111";
  const hash = `0x${"a".repeat(64)}`;
  const offer = { shop: owner, resourceId: keccak256(toBytes(config.resources[0]!)),
    start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
    deposit: 5000000n, feeBps: 300, offerId: 7n, expiry: 1799999400n };
  sessionStorage.setItem(`fairslot.pending-booking:${owner.toLowerCase()}:7`,
    JSON.stringify({ hash, owner, offer, shopSignature: `0x${"b".repeat(130)}`,
      sessionAddress: owner, broadcastAt: 1 }, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value));
  const bookingId = `0x${"c".repeat(64)}`;
  vi.mocked(resumeBooking).mockImplementation(async (_deps, input, onStep) => {
    expect(input.offer.offerId).toBe(7n);
    onStep({ step: "confirming", hash: hash as `0x${string}` });
    const result = { step: "confirmed" as const, bookingId: bookingId as `0x${string}`,
      hash: hash as `0x${string}` };
    onStep(result);
    return result;
  });
  const onConfirmed = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useBookingController(null, onConfirmed));
  await waitFor(() => expect(result.current.flow.step).toBe("confirmed"));
  expect(result.current.selected?.room).toBe("Treatment room 1");
  expect(result.current.flow.hash).toBe(hash);
  expect(resumeBooking).toHaveBeenCalledOnce();
  expect(onConfirmed).toHaveBeenCalledWith(bookingId);
});
