import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { relayRequest, requestVoucher } from "./relay";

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

describe("requestVoucher", () => {
  const input = { k: "0x1111111111111111111111111111111111111111" as const,
    txNonce: 2n, to: "0x2222222222222222222222222222222222222222" as const,
    data: "0x12345678" as const, gasLimit: 400_000n, maxFeePerGas: 1_000_000_000n };
  it("posts the exact voucher fields and parses numeric strings", async () => {
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(init);
      return { ok: true, json: async () => ({ sig: `0x${"11".repeat(65)}`,
        gasLimit: "350000", maxFeePerGas: "1000000000", epoch: "3",
        sponsor: "0x8971c1e3fe62b68c54928eff8f89d81b37f462e3" }) };
    }));
    const result = await requestVoucher(input);
    expect(result).toMatchObject({ gasLimit: 350_000n, maxFeePerGas: 1_000_000_000n,
      epoch: 3n });
    expect(Object.keys(JSON.parse(String(seen[0]?.body))).sort()).toEqual(["data", "k", "to", "txNonce"]);
    expect(JSON.parse(String(seen[0]?.body))).toMatchObject({ k: input.k, txNonce: "2",
      to: input.to, data: input.data });
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });
  it("returns Book denial without changing its name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true,
      json: async () => ({ denied: "SlotTaken" }) })));
    await expect(requestVoucher(input)).resolves.toEqual({ denied: "SlotTaken" });
  });
  it("retries 503 before returning a voucher", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503,
        headers: new Headers({ "Retry-After": "0.001" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ denied: "RateLimited" }) });
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestVoucher(input)).resolves.toEqual({ denied: "RateLimited" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("retries 429 before returning a denial", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429,
        headers: new Headers({ "Retry-After": "0.001" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ denied: "TooLate" }) });
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestVoucher(input)).resolves.toEqual({ denied: "TooLate" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
