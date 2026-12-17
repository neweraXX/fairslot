import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { keccak256, toBytes } from "viem";
import { config } from "../config";
import { resumeBooking, runBooking } from "../lib/flows/booking";
import { useBookingController } from "./useBookingController";
import type { WalletConnection } from "../lib/wallet/types";

vi.mock("../lib/flows/booking", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/flows/booking")>(),
  resumeBooking: vi.fn(), runBooking: vi.fn(),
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

it("restores the last confirmed booking after reload without sending", async () => {
  location.hash = "#/reserve";
  const owner = "0x1111111111111111111111111111111111111111";
  const hash = `0x${"a".repeat(64)}` as `0x${string}`;
  const bookingId = `0x${"c".repeat(64)}` as `0x${string}`;
  const offer = { shop: owner, resourceId: keccak256(toBytes(config.resources[0]!)),
    start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
    deposit: 5000000n, feeBps: 300, offerId: 7n, expiry: 1799999400n };
  sessionStorage.setItem(`fairslot.completed-booking:${owner.toLowerCase()}:7`,
    JSON.stringify({ hash, owner, offer, shopSignature: `0x${"b".repeat(130)}`,
      sessionAddress: owner, broadcastAt: 1, skipped: ["claim", "permit"] },
    (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value));
  vi.mocked(resumeBooking).mockImplementation(async (_deps, _input, onStep) => {
    const result = { step: "confirmed" as const, hash, bookingId,
      skipped: ["claim", "permit"] as ["claim", "permit"] };
    onStep(result);
    return result;
  });
  const onConfirmed = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useBookingController(null, onConfirmed));
  await waitFor(() => expect(result.current.flow.step).toBe("confirmed"));
  expect(result.current.flow.skipped).toEqual(["claim", "permit"]);
  expect(result.current.selected?.room).toBe("Treatment room 1");
  expect(onConfirmed).toHaveBeenCalledWith(bookingId);
});

it("reports a retryable pre-send error when session storage is unavailable", async () => {
  const owner = "0x1111111111111111111111111111111111111111";
  const offer = { shop: owner as `0x${string}`,
    resourceId: keccak256(toBytes(config.resources[0]!)),
    start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
    deposit: 5000000n, feeBps: 300, offerId: 7n, expiry: 1799999400n };
  const wallet = { kind: "demo", address: owner,
    signer: { address: owner, signTypedData: vi.fn() }, disconnect: vi.fn() } as WalletConnection;
  const { result } = renderHook(() => useBookingController(wallet, vi.fn()));
  await act(async () => result.current.setSelected({ id: offer.resourceId,
    room: "Treatment room 1", start: Number(offer.start), end: Number(offer.end),
    cancelBy: Number(offer.cancelBy), offerHash: `0x${"a".repeat(64)}`,
    offer, signature: `0x${"b".repeat(130)}` }));
  const unavailable = vi.spyOn(Storage.prototype, "getItem")
    .mockImplementation(() => { throw new Error("storage disabled"); });
  try {
    await act(async () => result.current.run());
    expect(result.current.flow).toMatchObject({ step: "failed",
      reason: "PreflightBlocked" });
    expect(result.current.flow.hash).toBeUndefined();
  } finally { unavailable.mockRestore(); }
});

it("blocks another send when an unresolved hash exists only in memory", async () => {
  const owner = "0x1111111111111111111111111111111111111111";
  const offer = { shop: owner as `0x${string}`,
    resourceId: keccak256(toBytes(config.resources[0]!)),
    start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
    deposit: 5000000n, feeBps: 300, offerId: 7n, expiry: 1799999400n };
  const wallet = { kind: "demo", address: owner,
    signer: { address: owner, signTypedData: vi.fn() }, disconnect: vi.fn() } as WalletConnection;
  const { result } = renderHook(() => useBookingController(wallet, vi.fn()));
  await act(async () => result.current.setSelected({ id: offer.resourceId,
    room: "Treatment room 1", start: Number(offer.start), end: Number(offer.end),
    cancelBy: Number(offer.cancelBy), offerHash: `0x${"a".repeat(64)}`,
    offer, signature: `0x${"b".repeat(130)}` }));
  const unknown = { step: "failed" as const, reason: "UNKNOWN" as const,
    hash: `0x${"c".repeat(64)}` as `0x${string}`, receiptStatus: "pending" as const };
  vi.mocked(runBooking).mockImplementation(async (_deps, _input, onStep) => {
    onStep(unknown);
    return unknown;
  });
  await act(async () => result.current.run());
  await act(async () => result.current.run());
  expect(result.current.flow.hash).toBe(unknown.hash);
  expect(runBooking).toHaveBeenCalledOnce();
});

it("sends a new booking when only an earlier completed record exists for the same offer", async () => {
  const owner = "0x1111111111111111111111111111111111111111";
  const offer = { shop: owner as `0x${string}`,
    resourceId: keccak256(toBytes(config.resources[0]!)),
    start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
    deposit: 5000000n, feeBps: 300, offerId: 7n, expiry: 1799999400n };
  sessionStorage.setItem(`fairslot.completed-booking:${owner.toLowerCase()}:7`,
    JSON.stringify({ hash: `0x${"a".repeat(64)}`, owner, offer,
      shopSignature: `0x${"b".repeat(130)}`, sessionAddress: owner, broadcastAt: 1 },
    (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value));
  const wallet = { kind: "demo", address: owner,
    signer: { address: owner, signTypedData: vi.fn() }, disconnect: vi.fn() } as WalletConnection;
  const { result } = renderHook(() => useBookingController(wallet, vi.fn()));
  await act(async () => result.current.setSelected({ id: offer.resourceId,
    room: "Treatment room 1", start: Number(offer.start), end: Number(offer.end),
    cancelBy: Number(offer.cancelBy), offerHash: `0x${"a".repeat(64)}`,
    offer, signature: `0x${"b".repeat(130)}` }));
  vi.mocked(runBooking).mockResolvedValue({ step: "idle" });
  await act(async () => result.current.run());
  expect(runBooking).toHaveBeenCalledOnce();
  expect(resumeBooking).not.toHaveBeenCalled();
});
