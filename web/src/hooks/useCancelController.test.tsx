import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BookingRecord } from "../lib/flows/types";
import { useCancelController } from "./useCancelController";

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

afterEach(() => { cleanup(); sessionStorage.clear(); mocks.resume.mockClear(); mocks.run.mockClear(); });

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
});
