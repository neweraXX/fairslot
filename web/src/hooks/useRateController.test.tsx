import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { useRateController } from "./useRateController";

vi.mock("../lib/sessionKey", () => ({ getSessionKey: () => null }));

const mocks = vi.hoisted(() => ({ run: vi.fn(async (..._args: unknown[]) => ({ step: "confirming" })) }));
vi.mock("../lib/flows/rate", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/flows/rate")>();
  return { ...original, runRate: mocks.run };
});

const owner = "0x1111111111111111111111111111111111111111" as const;
const id = `0x${"b".repeat(64)}`;
const record = { owner, state: 1, rated: false, end: 100n,
  amount: 5n, cancelBy: 90n } as BookingRecord;
const wallet = { kind: "demo", address: owner, signer: { address: owner, signTypedData: vi.fn() },
  disconnect: vi.fn() } as WalletConnection;
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); mocks.run.mockClear(); });

describe("pending rating recovery", () => {
  it("checks a saved rating on reload without requesting a new signature", async () => {
    const hash = `0x${"a".repeat(64)}`;
    sessionStorage.setItem(`fairslot.pending-rate:${owner.toLowerCase()}:${id.toLowerCase()}`,
      JSON.stringify({ hash, owner, bookingId: id, stars: 4, broadcastAt: 123456 }));
    const { result } = renderHook(() => useRateController({ name: "booking", id }, null, record, vi.fn()));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledOnce());
    expect(mocks.run.mock.calls[0]?.[1]).toMatchObject({ bookingId: id, owner: { address: owner } });
    expect(mocks.run.mock.calls[0]?.[1]).toMatchObject({ sessionKey: {} });
    await waitFor(() => expect(result.current.selection.stars).toBe(4));
  });
  it("clears the previous booking's selection on navigation", async () => {
    const nextId = `0x${"c".repeat(64)}`;
    const { result, rerender } = renderHook(({ bookingId }) => useRateController(
      { name: "booking", id: bookingId }, null, record, vi.fn()),
    { initialProps: { bookingId: id } });
    act(() => result.current.setSelection({ stars: 5, comment: "great" }));
    rerender({ bookingId: nextId });
    await waitFor(() => expect(result.current.selection).toEqual({ stars: 0, comment: "" }));
  });

  it("reports missing session storage before sending without a pending hash", async () => {
    const { result } = renderHook(() => useRateController({ name: "booking", id }, wallet, record, vi.fn()));
    await act(async () => { await result.current.run(5, "good"); });
    expect(result.current.flow).toMatchObject({ step: "failed", reason: "PreflightBlocked" });
    expect(result.current.flow.hash).toBeUndefined();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("uses confirmed event stars instead of the earlier selection", async () => {
    // The flow supplies this event only after matching it against the pending rating.
    mocks.run.mockImplementationOnce(async (_deps, _input, onStep) => {
      (onStep as (state: FlowState) => void)({ step: "confirmed", evidence: {
        events: [{ name: "Rated", args: { stars: 4 } }],
      } as unknown as FlowState["evidence"] });
      return { step: "confirmed" };
    });
    const pending = { hash: `0x${"a".repeat(64)}`, owner, bookingId: id, stars: 5 };
    sessionStorage.setItem(`fairslot.pending-rate:${owner.toLowerCase()}:${id.toLowerCase()}`,
      JSON.stringify(pending));
    const { result } = renderHook(() => useRateController({ name: "booking", id }, null, record, vi.fn()));
    await waitFor(() => expect(result.current.selection.stars).toBe(4));
  });

  it("resets the rating when the owner changes", async () => {
    const { result, rerender } = renderHook(({ currentRecord }) => useRateController(
      { name: "booking", id }, null, currentRecord, vi.fn()),
    { initialProps: { currentRecord: record } });
    act(() => result.current.setSelection({ stars: 5, comment: "great" }));
    rerender({ currentRecord: { ...record, owner: "0x2222222222222222222222222222222222222222" } });
    await waitFor(() => expect(result.current.selection).toEqual({ stars: 0, comment: "" }));
  });

  it("ignores a late confirmed rating from the previous owner", async () => {
    sessionStorage.setItem(`fairslot.pending-rate:${owner.toLowerCase()}:${id.toLowerCase()}`,
      JSON.stringify({ hash: `0x${"a".repeat(64)}`, owner, bookingId: id, stars: 5 }));
    let lateEmit: ((state: FlowState) => void) | undefined;
    mocks.run.mockImplementationOnce(async (_deps, _input, onStep) => {
      lateEmit = onStep as typeof lateEmit;
      return { step: "confirming" };
    });
    const { result, rerender } = renderHook(({ currentRecord }) => useRateController(
      { name: "booking", id }, null, currentRecord, vi.fn()),
    { initialProps: { currentRecord: record } });
    await waitFor(() => expect(lateEmit).toBeDefined());
    rerender({ currentRecord: { ...record, owner: "0x2222222222222222222222222222222222222222" } });
    await waitFor(() => expect(result.current.selection.stars).toBe(0));
    act(() => lateEmit?.({ step: "confirmed", evidence: { events: [
      { name: "Rated", args: { stars: 5 } },
    ] } as unknown as FlowState["evidence"] }));
    expect(result.current.flow.step).toBe("idle");
    expect(result.current.selection.stars).toBe(0);
  });

  it("reports blocked storage before attempting a new rating", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const { result } = renderHook(() => useRateController({ name: "booking", id }, wallet, record, vi.fn()));
    await act(async () => { await result.current.run(5, "good"); });
    expect(result.current.flow).toMatchObject({ step: "failed", reason: "PreflightBlocked" });
    expect(mocks.run).not.toHaveBeenCalled();
  });
});
