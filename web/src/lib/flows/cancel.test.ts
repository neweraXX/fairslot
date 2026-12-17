import { describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import type { TxEvidence } from "@sdk/evidence";
import { pendingCancelKey, resumeCancel, runCancel } from "./cancel";
import type { BookingRecord, CancelInput, FlowDependencies, FlowReceipt, FlowState } from "./types";

const owner = privateKeyToAccount(`0x${"11".repeat(32)}`);
const other = privateKeyToAccount(`0x${"33".repeat(32)}`);
const sessionKey = privateKeyToAccount(`0x${"22".repeat(32)}`);
const bookingId = `0x${"55".repeat(32)}` as Hex;
const hash = `0x${"66".repeat(32)}` as Hex;
const record: BookingRecord = { owner: owner.address, state: 1, cancelBy: 1_900_000_900n, amount: 5_000_000n };
const validEvidence = { validity: "VALID", status: 1, eventStatus: "MATCHED" } as TxEvidence;
const cancelledReceipt: FlowReceipt = {
  status: "success", blockNumber: 101n,
  events: [{ name: "CustomerCancelled", address: owner.address, args: { bookingId, owner: owner.address } }],
};

function setup(overrides: { receipt?: unknown; account?: () => Address; evidence?: unknown } = {}) {
  const memory = new Map<string, string>();
  const key = pendingCancelKey(owner.address, bookingId);
  const rpc = {
    latestBlock: vi.fn(async () => ({ number: 100n, timestamp: 1_900_000_000n })),
    readBooking: vi.fn(async () => record),
    bookNonce: vi.fn(async () => 0n),
    tokenBalanceAt: vi.fn(async (_owner: Address, block: bigint) => (block >= 101n ? 50_000_000n : 45_000_000n)),
    prepareCancel: vi.fn(async () => `0x${"aa".repeat(65)}` as Hex),
    preflightCancel: vi.fn(async () => undefined),
    sendCancel: vi.fn(async () => {
      expect(memory.has(key)).toBe(false); // nothing is stored before the broadcast
      return hash;
    }),
    receipt: vi.fn(async () => {
      expect(memory.has(key)).toBe(true); // pending is stored BEFORE the receipt is awaited
      return (overrides.receipt === undefined ? cancelledReceipt : overrides.receipt) as FlowReceipt | null;
    }),
    evidence: vi.fn(async () => (overrides.evidence ?? validEvidence) as TxEvidence),
  };
  const deps = {
    rpc,
    relay: {
      challenge: vi.fn(async (address: string) => ({
        k: address, nonce: `0x${"88".repeat(32)}`, expiry: 1_900_000_100n,
      })),
      activate: vi.fn(async () => ({ status: "already_active" })),
      activation: vi.fn(async () => ({ status: "confirmed" })),
    },
    clock: { nowSeconds: () => 1_900_000_000n, nowMilliseconds: () => 1_900_000_000_000 },
    storage: {
      get: (name: string) => memory.get(name) ?? null,
      set: (name: string, value: string) => { memory.set(name, value); },
      remove: (name: string) => { memory.delete(name); },
    },
    evidenceContext: vi.fn(async () => ({}) as never),
    accountAddress: overrides.account ?? (() => owner.address),
    activationWait: { intervalMs: 1, timeoutMs: 3, sleep: async () => undefined },
  } as unknown as FlowDependencies;
  return { deps, rpc, memory, key };
}

const input: CancelInput = {
  bookingId, sessionKey, sponsor: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", record,
  owner: { address: owner.address, signTypedData: (typed) => owner.signTypedData(typed as never) },
};
const run = (deps: FlowDependencies) => runCancel(deps, input, () => undefined);

describe("F5a cancellation flow", () => {
  it("stores the pending hash before awaiting the receipt and clears it when confirmed", async () => {
    const { deps, memory, key } = setup();
    const result = await run(deps);
    expect(result.step).toBe("confirmed");
    expect(result.hash).toBe(hash);
    expect(memory.has(key)).toBe(false);
  });

  it("reports UNKNOWN with the hash when no receipt arrives and never broadcasts twice", async () => {
    const { deps, rpc, memory, key } = setup({ receipt: null });
    const result = await run(deps);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(memory.has(key)).toBe(true);
    const resumed = await resumeCancel(deps, { bookingId, owner: owner.address }, () => undefined);
    expect(resumed).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(rpc.sendCancel).toHaveBeenCalledOnce();
  });

  it("checks an existing pending cancellation instead of broadcasting again", async () => {
    const { deps, rpc } = setup({ receipt: null });
    await run(deps);
    expect(await run(deps)).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(rpc.sendCancel).toHaveBeenCalledOnce();
  });

  it("keeps the pending hash when receipt or refund balance RPC throws", async () => {
    for (const stage of ["receipt", "tokenBalanceAt"] as const) {
      const { deps, rpc, memory, key } = setup();
      if (stage === "receipt") rpc.receipt.mockRejectedValueOnce(new Error("RPC unavailable"));
      else rpc.tokenBalanceAt.mockImplementationOnce(async () => 45_000_000n)
        .mockRejectedValueOnce(new Error("RPC unavailable"));
      expect(await run(deps)).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
      expect(memory.has(key)).toBe(true);
      expect(rpc.sendCancel).toHaveBeenCalledOnce();
    }
  });

  it("resumes after a reload by looking the hash up, without sending again", async () => {
    const first = setup({ receipt: null });
    await run(first.deps);
    const reloaded = setup();
    reloaded.memory.set(first.key, first.memory.get(first.key)!);
    const states: FlowState[] = [];
    const result = await resumeCancel(reloaded.deps, { bookingId, owner: owner.address }, (s) => states.push(s));
    expect(result.step).toBe("confirmed");
    expect(reloaded.rpc.sendCancel).not.toHaveBeenCalled();
    expect(reloaded.rpc.receipt).toHaveBeenCalledWith(hash);
    expect(reloaded.memory.has(first.key)).toBe(false);
    expect(states[0]).toMatchObject({ step: "confirming", hash });
  });

  it("resuming with nothing stored fails without any chain call", async () => {
    const { deps, rpc } = setup();
    const result = await resumeCancel(deps, { bookingId, owner: owner.address }, () => undefined);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN" });
    expect(rpc.receipt).not.toHaveBeenCalled();
  });

  it("classifies a known revert, clears pending and allows a fresh attempt", async () => {
    for (const classifier of ["SPONSOR_DECLINED", "APPROVED_APP_REVERT"] as const) {
      const { deps, rpc, memory, key } = setup({
        receipt: { status: "reverted", blockNumber: 101n, events: [] },
        evidence: { ...validEvidence, classifier },
      });
      const result = await run(deps);
      expect(result).toMatchObject({ step: "failed", reason: classifier });
      expect(result.hash).toBeUndefined();
      expect(result.message).toContain("the deposit was not refunded by this transaction");
      expect(memory.has(key)).toBe(false);
      expect((await run(deps)).step).toBe("failed");
      expect(rpc.sendCancel).toHaveBeenCalledTimes(2);
    }
  });

  it("keeps the hash on an evidence mismatch after broadcast", async () => {
    const { deps } = setup({ evidence: { ...validEvidence, validity: "INVALID" } });
    const result = await run(deps);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
  });

  it("resumes with the saved owner even when the connected account changes", async () => {
    const { deps, rpc } = setup({ receipt: null, account: () => other.address });
    const key = pendingCancelKey(owner.address, bookingId);
    deps.storage.set(key, JSON.stringify({ hash, owner: owner.address, bookingId,
      amount: "5000000", balanceBefore: "45000000", broadcastAt: 1 }));
    expect(await resumeCancel(deps, { bookingId, owner: owner.address }, () => undefined))
      .toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(rpc.receipt).toHaveBeenCalledWith(hash);
    expect(rpc.sendCancel).not.toHaveBeenCalled();
  });

  it("stops and stores nothing when the wallet changes before the broadcast", async () => {
    let calls = 0;
    const { deps, rpc, memory } = setup({ account: () => (++calls > 2 ? other.address : owner.address) });
    const result = await run(deps);
    expect(result).toMatchObject({ step: "failed", reason: "AccountChanged" });
    expect(rpc.sendCancel).not.toHaveBeenCalled();
    expect(memory.size).toBe(0);
  });

  it("keeps following the original owner's hash when the wallet changes after the broadcast", async () => {
    let sent = false;
    const { deps, rpc } = setup({ account: () => (sent ? other.address : owner.address) });
    rpc.sendCancel.mockImplementation(async () => { sent = true; return hash; });
    const result = await run(deps);
    expect(result.step).toBe("confirmed");
  });

  it("rejects a booking that is not funded, is past its deadline or belongs to someone else", async () => {
    for (const bad of [{ state: 2 }, { cancelBy: 1_899_999_000n }, { owner: other.address }]) {
      const { deps, rpc } = setup();
      rpc.readBooking.mockResolvedValue({ ...record, ...bad });
      const result = await run(deps);
      expect(result.step).toBe("failed");
      expect(rpc.sendCancel).not.toHaveBeenCalled();
    }
  });
});
