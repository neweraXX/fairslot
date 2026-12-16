import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BookingRecord } from "../lib/flows/types";
import { useRateController } from "./useRateController";

const mocks = vi.hoisted(() => ({ run: vi.fn(async (..._args: unknown[]) => ({ step: "confirming" })) }));
vi.mock("../lib/flows/rate", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/flows/rate")>();
  return { ...original, runRate: mocks.run };
});

const owner = "0x1111111111111111111111111111111111111111" as const;
const id = `0x${"b".repeat(64)}`;
const record = { owner, state: 1, rated: false, end: 100n,
  amount: 5n, cancelBy: 90n } as BookingRecord;
afterEach(() => { cleanup(); sessionStorage.clear(); mocks.run.mockClear(); });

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
});
