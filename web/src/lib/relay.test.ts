import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { relayRequest } from "./relay";

beforeEach(() => vi.stubEnv("VITE_MOCK", "0"));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("relayRequest", () => {
  it("gives every request a timeout signal so a sleeping relay cannot hang the page", async () => {
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(init);
      return { ok: true, json: async () => ({ ok: 1 }) };
    }));
    await expect(relayRequest("/x")).resolves.toEqual({ ok: 1 });
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });
  it("keeps a signal the caller passed", async () => {
    const own = new AbortController();
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(init);
      return { ok: true, json: async () => ({}) };
    }));
    await relayRequest("/x", { signal: own.signal });
    expect(seen[0]?.signal).toBe(own.signal);
  });
  it("retries after a request that timed out", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: 2 }) });
    vi.stubGlobal("fetch", fetchMock);
    await expect(relayRequest("/x")).resolves.toEqual({ ok: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
