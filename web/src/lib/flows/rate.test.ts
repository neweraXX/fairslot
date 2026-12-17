import { describe, expect, it, vi } from "vitest";
import { keccak256, stringToBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { TxEvidence } from "@sdk/evidence";
import { pendingRateKey, runRate } from "./rate";
import type { FlowDependencies, FlowReceipt, RateInput } from "./types";

const owner = privateKeyToAccount(`0x${"11".repeat(32)}`);
const key = privateKeyToAccount(`0x${"22".repeat(32)}`);
const shop = "0x3333333333333333333333333333333333333333" as const;
const bookingId = `0x${"44".repeat(32)}` as Hex;
const hash = `0x${"55".repeat(32)}` as Hex;
const zeroHash = `0x${"00".repeat(32)}` as Hex;
const validEvidence = { validity: "VALID", status: 1, eventStatus: "MATCHED" } as TxEvidence;

function input(comment?: string): RateInput {
  return {
    bookingId,
    owner: { address: owner.address, signTypedData: (data) => owner.signTypedData(data as never) },
    sessionKey: key,
    stars: 5,
    comment,
  };
}

function setup(state = 1, end = 90n) {
  const memory = new Map<string, string>();
  const rpc = {
    latestBlock: vi.fn(async () => ({ number: 100n, timestamp: 100n })),
    readBooking: vi.fn(async () => ({ owner: owner.address, shop, state, rated: false,
      end, cancelBy: 80n, amount: 5n })),
    bookNonce: vi.fn(async () => 7n),
    prepareRate: vi.fn(async () => "0x1234" as Hex),
    preflightRate: vi.fn(async () => undefined),
    sendRate: vi.fn(async () => hash),
    receipt: vi.fn(async (): Promise<FlowReceipt | null> => ({
      status: "success", blockNumber: 101n,
      events: [{ name: "Rated", address: "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c",
        args: { bookingId, owner: owner.address, shop, stars: 5,
          commentHash: zeroHash, shopCancelled: state === 3 } }],
    })),
    evidence: vi.fn(async () => validEvidence),
  };
  const deps = {
    rpc,
    relay: { challenge: vi.fn(async () => ({ k: key.address,
      nonce: `0x${"66".repeat(32)}`, expiry: 1000n, chainId: 688689 })),
      activate: vi.fn(async () => ({ status: "confirmed" })),
      activation: vi.fn(async () => ({ status: "confirmed" })) },
    clock: { nowSeconds: () => 100n, nowMilliseconds: () => 100000 },
    storage: { get: (name: string) => memory.get(name) ?? null,
      set: (name: string, value: string) => memory.set(name, value),
      remove: (name: string) => memory.delete(name) },
    evidenceContext: vi.fn(async (_owner, expectedAction) => ({ expectedAction }) as never),
    accountAddress: () => owner.address,
  } as unknown as FlowDependencies;
  return { deps, rpc, memory };
}

describe("runRate", () => {
  it.each([[1, 90n], [4, 90n], [3, 200n]])(
    "confirms eligible state %i at end %i", async (state, end) => {
      const { deps, rpc, memory } = setup(state, end);
      const result = await runRate(deps, input(), () => undefined);
      expect(result.step).toBe("confirmed");
      expect(rpc.sendRate).toHaveBeenCalledOnce();
      expect(memory.size).toBe(0);
      expect(deps.evidenceContext).toHaveBeenCalledWith(owner.address,
        expect.objectContaining({ eventName: "Rated", shopCancelled: state === 3 }));
    },
  );

  it.each([[1, 200n, "TooEarly"], [4, 200n, "TooEarly"],
    [2, 90n, "WrongState"]])("rejects state %i end %i", async (state, end, reason) => {
    const { deps, rpc } = setup(state, end);
    const result = await runRate(deps, input(), () => undefined);
    expect(result.message).toContain(reason);
    expect(result.reason).toBe("RatingNotAllowed");
    expect(rpc.prepareRate).not.toHaveBeenCalled();
  });

  it("rejects already rated and wrong owner before signing", async () => {
    const first = setup();
    first.rpc.readBooking.mockResolvedValueOnce({ owner: owner.address, shop, state: 1,
      rated: true, end: 90n, cancelBy: 80n, amount: 5n });
    expect((await runRate(first.deps, input(), () => undefined)).reason).toBe("AlreadyRated");
    expect(first.rpc.prepareRate).not.toHaveBeenCalled();
    const second = setup();
    second.rpc.readBooking.mockResolvedValueOnce({ owner: key.address, shop, state: 1,
      rated: false, end: 90n, cancelBy: 80n, amount: 5n });
    expect((await runRate(second.deps, input(), () => undefined)).reason).toBe("RatingNotAllowed");
    expect(second.rpc.prepareRate).not.toHaveBeenCalled();
  });

  it("hashes trimmed Unicode and maps empty comments to zero", async () => {
    const first = setup();
    const expected = keccak256(stringToBytes("café 🌟"));
    first.rpc.receipt.mockResolvedValueOnce({ status: "success", blockNumber: 101n,
      events: [{ name: "Rated", address: "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c",
        args: { bookingId, owner: owner.address, shop, stars: 5,
          commentHash: expected, shopCancelled: false } }] });
    expect((await runRate(first.deps, input(" café 🌟 "), () => undefined)).step).toBe("confirmed");
    expect(first.rpc.prepareRate).toHaveBeenCalledWith(expect.anything(), 7n, expected);
    const second = setup();
    await runRate(second.deps, input("   "), () => undefined);
    expect(second.rpc.prepareRate).toHaveBeenCalledWith(expect.anything(), 7n, zeroHash);
  });

  it("rejects comments over 280 code points and invalid stars", async () => {
    const { deps, rpc } = setup();
    expect((await runRate(deps, input("🌟".repeat(281)), () => undefined)).reason)
      .toBe("CommentTooLong");
    expect((await runRate(deps, { ...input(), stars: 0 }, () => undefined)).reason)
      .toBe("RatingNotAllowed");
    expect(rpc.prepareRate).not.toHaveBeenCalled();
  });

  it("classifies wallet rejection and preflight block without sending", async () => {
    const rejected = setup();
    rejected.rpc.prepareRate.mockRejectedValueOnce(Object.assign(new Error("declined"), { code: 4001 }));
    expect((await runRate(rejected.deps, input(), () => undefined)).reason).toBe("UserRejected");
    expect(rejected.rpc.sendRate).not.toHaveBeenCalled();
    const blocked = setup();
    blocked.rpc.preflightRate.mockRejectedValueOnce(new Error("PreflightBlocked:willPay false"));
    expect((await runRate(blocked.deps, input(), () => undefined)).reason).toBe("PreflightBlocked");
    expect(blocked.rpc.sendRate).not.toHaveBeenCalled();
  });

  it("keeps pending on timeout and resumes without sending again", async () => {
    const { deps, rpc, memory } = setup();
    rpc.receipt.mockResolvedValueOnce(null);
    const first = await runRate(deps, input(), () => undefined);
    expect(first).toMatchObject({ reason: "UNKNOWN", hash });
    expect(memory.size).toBe(1);
    const reloaded = { ...deps, rpc: { ...deps.rpc,
      sendRate: vi.fn(async () => { throw new Error("unexpected resend"); }) } };
    const second = await runRate(reloaded, input(), () => undefined);
    expect(second.step).toBe("confirmed");
    expect(rpc.sendRate).toHaveBeenCalledOnce();
    expect(memory.size).toBe(0);
  });

  it("keeps the pending hash when receipt or evidence RPC throws", async () => {
    for (const stage of ["receipt", "evidence"] as const) {
      const { deps, rpc, memory } = setup();
      rpc[stage].mockRejectedValueOnce(new Error("RPC unavailable"));
      expect(await runRate(deps, input(), () => undefined))
        .toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
      expect(memory.has(pendingRateKey(owner.address, bookingId))).toBe(true);
      expect(rpc.sendRate).toHaveBeenCalledOnce();
    }
  });

  it("ends a known revert and permits a new rating attempt", async () => {
    const { deps, rpc, memory } = setup();
    rpc.receipt.mockResolvedValueOnce({ status: "reverted", blockNumber: 101n, events: [] });
    const result = await runRate(deps, input(), () => undefined);
    expect(result).toMatchObject({ step: "failed", reason: "APPROVED_APP_REVERT" });
    expect(result.hash).toBeUndefined();
    expect(result.message).toContain("the deposit was not refunded by this transaction");
    expect(memory.size).toBe(0);
    expect((await runRate(deps, input(), () => undefined)).step).toBe("confirmed");
    expect(rpc.sendRate).toHaveBeenCalledTimes(2);
  });

  it("puts the matched Rated event into the confirmed result", async () => {
    const { deps } = setup();
    const result = await runRate(deps, input(), () => undefined);
    expect(result.evidence?.events?.[0]).toMatchObject({ name: "Rated", args: { stars: 5 } });
  });

  it("does not sign if the connected account changes during session setup", async () => {
    const { deps, rpc } = setup();
    let reads = 0;
    deps.accountAddress = () => ++reads > 1 ? key.address : owner.address;
    expect(await runRate(deps, input(), () => undefined))
      .toMatchObject({ step: "failed", reason: "AccountChanged" });
    expect(rpc.prepareRate).not.toHaveBeenCalled();
  });

  it("rejects mismatched event and keeps pending", async () => {
    const { deps, rpc, memory } = setup();
    rpc.receipt.mockResolvedValueOnce({ status: "success", blockNumber: 101n,
      events: [{ name: "Rated", address: "0x19f36BcE7eD1837922262F54fcb704EE8aCb826c",
        args: { bookingId, owner: owner.address, shop, stars: 4,
          commentHash: zeroHash, shopCancelled: false } }] });
    expect(await runRate(deps, input(), () => undefined))
      .toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(rpc.evidence).not.toHaveBeenCalled();
    expect(memory.size).toBe(1);
  });
});
