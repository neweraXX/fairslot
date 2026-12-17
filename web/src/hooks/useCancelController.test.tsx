import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { useCancelController } from "./useCancelController";

vi.mock("../lib/sessionKey", () => ({ getSessionKey: () => null }));

const mocks = vi.hoisted(() => ({
  resume: vi.fn(async (..._args: unknown[]) => ({ step: "confirming" })),
  run: vi.fn(),
}));
vi.mock("../lib/flows/cancel", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/flows/cancel")>();
  return { ...original, resumeCancel: mocks.resume, runCancel: mocks.run };
});

const owner = "0x1111111111111111111111111111111111111111";
const id = `0x${"b".repeat(64)}`;
const record = { owner, state: 1, amount: 5_000_000n, cancelBy: 100n } as BookingRecord;
const wallet = { kind: "demo", address: owner, signer: { address: owner, signTypedData: vi.fn() },
  disconnect: vi.fn() } as WalletConnection;

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); sessionStorage.clear();
  mocks.resume.mockClear(); mocks.run.mockClear();
});

describe("pending cancellation recovery", () => {
  it("resumes by stored hash on a disconnected deep link without broadcasting", async () => {
    const hash = `0x${"a".repeat(64)}`;
    sessionStorage.setItem(`fairslot.pending-cancel:${owner.toLowerCase()}:${id.toLowerCase()}`,
      JSON.stringify({ hash, owner, bookingId: id, amount: "5000000",
        balanceBefore: "45000000", broadcastAt: 123456 }));
    const setFlow = vi.fn();
    const { result } = renderHook(() => useCancelController(
      { name: "booking", id }, null, record, setFlow, vi.fn()));
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(1));
    expect(mocks.resume.mock.calls[0]?.[1]).toEqual({ bookingId: id, owner });
    expect(result.current.requestedAt).toBe(123456);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("does not broadcast or offer a status check when the session key is unavailable", async () => {
    const setFlow = vi.fn();
    const { result } = renderHook(() => useCancelController(
      { name: "booking", id }, wallet, record, setFlow, vi.fn()));
    await act(async () => { await result.current.run(); });
    expect(setFlow).toHaveBeenLastCalledWith(expect.objectContaining({
      step: "failed", reason: "PreflightBlocked",
    }));
    expect(setFlow.mock.lastCall?.[0].hash).toBeUndefined();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("resets the old flow and ignores a late result after owner changes", async () => {
    const setFlow = vi.fn();
    const nextRecord = { ...record, owner: "0x2222222222222222222222222222222222222222" } as BookingRecord;
    const hash = `0x${"a".repeat(64)}`;
    sessionStorage.setItem(`fairslot.pending-cancel:${owner.toLowerCase()}:${id.toLowerCase()}`,
      JSON.stringify({ hash, owner, bookingId: id, amount: "5000000",
        balanceBefore: "45000000", broadcastAt: 1 }));
    let lateEmit: ((state: { step: "confirmed" }) => void) | undefined;
    mocks.resume.mockImplementationOnce(async (_deps, _input, onStep) => {
      lateEmit = onStep as typeof lateEmit;
      return { step: "confirming" };
    });
    const { rerender } = renderHook(({ currentRecord }) => useCancelController(
      { name: "booking", id }, null, currentRecord, setFlow, vi.fn()),
    { initialProps: { currentRecord: record } });
    await waitFor(() => expect(lateEmit).toBeDefined());
    rerender({ currentRecord: nextRecord });
    await waitFor(() => expect(setFlow).toHaveBeenCalledWith({ step: "idle" }));
    const before = setFlow.mock.calls.length;
    act(() => lateEmit?.({ step: "confirmed" }));
    expect(setFlow).toHaveBeenCalledTimes(before);
  });

  it("reports unavailable storage without offering a pending status", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const setFlow = vi.fn();
    const { result } = renderHook(() => useCancelController(
      { name: "booking", id }, wallet, record, setFlow, vi.fn()));
    await act(async () => { await result.current.run(); });
    expect(setFlow).toHaveBeenLastCalledWith(expect.objectContaining({
      step: "failed", reason: "PreflightBlocked",
    }));
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("does not reset the booking flow when wallet or record changes on the reserve route", () => {
    const setFlow = vi.fn();
    const { rerender } = renderHook(({ currentWallet, currentRecord }) => useCancelController(
      { name: "home" }, currentWallet, currentRecord, setFlow, vi.fn()),
    { initialProps: { currentWallet: null as WalletConnection | null,
      currentRecord: null as BookingRecord | null } });
    rerender({ currentWallet: wallet, currentRecord: record });
    expect(setFlow).not.toHaveBeenCalled();
  });
});
