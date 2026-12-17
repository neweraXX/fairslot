import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { Route } from "../router";
import { bookingReadAt, useLatestBlock } from "./useLatestBlock";

const { getBlock, readContract } = vi.hoisted(() => ({
  getBlock: vi.fn(), readContract: vi.fn(),
}));
vi.mock("../lib/chain", () => ({ publicClient: { getBlock, readContract } }));

const owner = "0x1111111111111111111111111111111111111111";
const idA = `0x${"a".repeat(64)}`;
const idB = `0x${"b".repeat(64)}`;
const row = (state = 1) => [state, owner, owner, 0n, 0n, 500n, 400n, 5_000_000n, 0n, false];
const route = (id: string): Route => ({ name: "booking", id });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("booking read snapshot", () => {
  it("reads the record at the displayed block and records read time", async () => {
    getBlock.mockResolvedValue({ number: 123n, timestamp: 300n });
    readContract.mockResolvedValue(row());
    const { result } = renderHook(() => useLatestBlock(route(idA), null));
    expect(result.current.state).toBe("loading");
    await waitFor(() => expect(result.current.state).toBe("FUNDED"));
    expect(readContract).toHaveBeenCalledWith(expect.objectContaining({
      args: [idA], blockNumber: 123n,
    }));
    expect(result.current.blockNumber).toBe(123n);
    expect(result.current.timestamp).toBe(300n);
    expect(bookingReadAt(result.current.record)).toEqual(expect.any(Number));
  });

  it("clears the old booking immediately when the ID changes", async () => {
    getBlock.mockResolvedValue({ number: 123n, timestamp: 300n });
    readContract.mockResolvedValueOnce(row()).mockImplementationOnce(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ id }) => useLatestBlock(route(id), null), {
      initialProps: { id: idA },
    });
    await waitFor(() => expect(result.current.record).not.toBeNull());
    rerender({ id: idB });
    expect(result.current.record).toBeNull();
    expect(result.current.blockNumber).toBeNull();
    expect(result.current.state).toBe("loading");
  });

  it("shows error and retries a failed read", async () => {
    getBlock.mockResolvedValue({ number: 123n, timestamp: 300n });
    readContract.mockRejectedValueOnce(new Error("RPC unavailable")).mockResolvedValueOnce(row());
    const { result } = renderHook(() => useLatestBlock(route(idA), null));
    await waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.blockNumber).toBeNull();
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.state).toBe("FUNDED"));
  });

  it("keeps the same booking's record while re-reading after refresh", async () => {
    getBlock.mockResolvedValue({ number: 123n, timestamp: 300n });
    readContract.mockResolvedValue(row());
    const { result } = renderHook(() => useLatestBlock(route(idA), null));
    await waitFor(() => expect(result.current.state).toBe("FUNDED"));
    const owner = result.current.record?.owner;
    act(() => result.current.refresh());
    expect(result.current.record?.owner).toBe(owner);
    await waitFor(() => expect(result.current.state).toBe("FUNDED"));
  });

  it("does not present an empty contract record as a zero deposit", async () => {
    getBlock.mockResolvedValue({ number: 123n, timestamp: 300n });
    readContract.mockResolvedValue(row(0));
    const { result } = renderHook(() => useLatestBlock(route(idA), null));
    await waitFor(() => expect(result.current.state).toBe("NONE"));
    expect(result.current.record).toBeNull();
    expect(result.current.blockNumber).toBe(123n);
  });
});
