import { describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { TxEvidence } from "@sdk/evidence";
import type { Offer } from "@sdk/typed";
import type { BookingInput, FlowDependencies, FlowReceipt } from "./types";
import { readPendingBooking, resumeBooking, runBooking } from "./booking";

const ownerAccount = privateKeyToAccount(`0x${"11".repeat(32)}`);
const key = privateKeyToAccount(`0x${"22".repeat(32)}`);
const offer: Offer = {
  shop: "0x3333333333333333333333333333333333333333",
  resourceId: `0x${"44".repeat(32)}`,
  start: 1_900_000_800n,
  end: 1_900_002_600n,
  deposit: 5_000_000n,
  cancelBy: 1_900_000_200n,
  feeBps: 300,
  offerId: 7n,
  expiry: 1_900_000_100n,
};
const bookingId = `0x${"55".repeat(32)}` as `0x${string}`;
const hash = `0x${"66".repeat(32)}` as `0x${string}`;
const bookedEvent = {
  name: "Booked",
  address: "0x7777777777777777777777777777777777777777" as `0x${string}`,
  args: { bookingId, owner: ownerAccount.address },
};
const validEvidence = {
  validity: "VALID",
  status: 1,
  eventStatus: "MATCHED",
} as TxEvidence;

function makeDependencies(overrides: Record<string, unknown> = {}) {
  const memory = new Map<string, string>();
  const rpc = {
    latestBlock: vi.fn(async () => ({
      number: 100n,
      timestamp: 1_900_000_000n,
    })),
    slotState: vi.fn(async () => 0n),
    tokenBalance: vi.fn(async () => 5_000_000n),
    allowance: vi.fn(async () => 5_000_000n),
    usedNonce: vi.fn(async () => false),
    tokenNonce: vi.fn(async () => 0n),
    claimNonce: vi.fn(async () => 0n),
    bookNonce: vi.fn(async () => 0n),
    sendClaim: vi.fn(async () => hash),
    prepareBook: vi.fn(async () => ({
      use: false,
      value: 0n,
      deadline: 0n,
      v: 0,
      r: `0x${"00".repeat(32)}` as `0x${string}`,
      s: `0x${"00".repeat(32)}` as `0x${string}`,
    })),
    sendBook: vi.fn(async () => hash),
    preflight: vi.fn(async () => undefined),
    receipt: vi.fn(
      async (): Promise<FlowReceipt | null> => ({
        status: "success" as const,
        blockNumber: 101n,
        events: [bookedEvent],
      }),
    ),
    evidence: vi.fn(async () => validEvidence),
    readBooking: vi.fn(),
    sendCancel: vi.fn(),
    prepareCancel: vi.fn(),
    preflightCancel: vi.fn(),
    tokenBalanceAt: vi.fn(),
  };
  const deps = {
    rpc,
    relay: {
      challenge: vi.fn(async (address: string) => ({
        k: address,
        nonce: `0x${"88".repeat(32)}`,
        expiry: 1_900_000_100n,
        chainId: 688689,
      })),
      activate: vi.fn(async () => ({ status: "confirmed" })),
      activation: vi.fn(async () => ({ status: "confirmed" })),
    },
    clock: {
      nowSeconds: () => 1_900_000_000n,
      nowMilliseconds: () => 1_900_000_000_000,
    },
    storage: {
      get: (keyName: string) => memory.get(keyName) ?? null,
      set: (keyName: string, value: string) => memory.set(keyName, value),
      remove: (keyName: string) => memory.delete(keyName),
    },
    verifyOffer: vi.fn(async () => []),
    evidenceContext: vi.fn(async () => ({}) as never),
    accountAddress: () => ownerAccount.address,
    ...overrides,
  } as unknown as FlowDependencies;
  return { deps, rpc, memory };
}

function makeInput(): BookingInput {
  return {
    offer,
    shopSignature: `0x${"99".repeat(65)}`,
    owner: {
      address: ownerAccount.address,
      signTypedData: (typed) => ownerAccount.signTypedData(typed as never),
    },
    sessionKey: key,
    sponsor: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  };
}

describe("runBooking", () => {
  it("confirms only after a successful receipt and valid Booked evidence", async () => {
    const { deps, rpc } = makeDependencies();
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("confirmed");
    expect(result.bookingId).toBe(bookingId);
    expect(rpc.sendBook).toHaveBeenCalledOnce();
    expect(rpc.evidence).toHaveBeenCalledOnce();
  });

  it("does not broadcast when the offer has expired", async () => {
    const { deps, rpc } = makeDependencies({
      verifyOffer: vi.fn(async () => ["OFFER_EXPIRED"]),
    });
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("OfferExpired");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("reports a changed slot separately from an expired offer", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.slotState.mockResolvedValue(1n);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("SlotTaken");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("requests a token claim only when the owner lacks the deposit", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.tokenBalance.mockResolvedValue(0n);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("confirmed");
    expect(rpc.sendClaim).toHaveBeenCalledOnce();
  });

  it("does not request a claim when the balance covers the deposit", async () => {
    const { deps, rpc } = makeDependencies();
    await runBooking(deps, makeInput(), () => undefined);

    expect(rpc.sendClaim).not.toHaveBeenCalled();
  });

  it("checks the session relay and treats an already active K as ready", async () => {
    const { deps, rpc } = makeDependencies();
    deps.relay.activate = vi.fn(async () => ({ status: "already_active" }));
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("confirmed");
    expect(deps.relay.challenge).toHaveBeenCalledOnce();
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("blocks if the connected account changes before broadcast", async () => {
    const { deps, rpc } = makeDependencies({
      accountAddress: () => "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    });
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("AccountChanged");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("keeps the transaction hash in storage while receipt confirmation is pending", async () => {
    const { deps, rpc, memory } = makeDependencies();
    rpc.receipt.mockResolvedValue(null);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("TIMEOUT");
    expect(memory.size).toBe(1);
  });

  it("does not claim success when the Booked owner does not match", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.receipt.mockResolvedValue({
      status: "success",
      blockNumber: 101n,
      events: [{ ...bookedEvent, args: { bookingId, owner: key.address } }],
    });
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(result.reason).toBe("UNKNOWN");
    expect(rpc.evidence).not.toHaveBeenCalled();
  });

  it("keeps evidence with a mismatched event from becoming confirmed", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.evidence.mockResolvedValue({
      ...validEvidence,
      eventStatus: "INVALID",
    } as TxEvidence);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(rpc.evidence).toHaveBeenCalledOnce();
  });

  it("does not sign a book intent when the owner nonce was already consumed", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.usedNonce.mockResolvedValue(true);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("UNKNOWN");
    expect(rpc.prepareBook).not.toHaveBeenCalled();
  });

  it("stops after a failed claim instead of preparing the booking", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.tokenBalance.mockResolvedValue(0n);
    rpc.sendClaim.mockRejectedValue(new Error("ClaimFailed"));
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(rpc.sendClaim).toHaveBeenCalledOnce();
    expect(rpc.prepareBook).not.toHaveBeenCalled();
  });

  it("waits for a pending activation and then stops if it never confirms", async () => {
    const { deps, rpc } = makeDependencies();
    deps.activationWait = { intervalMs: 1_000, timeoutMs: 3_000, sleep: async () => undefined };
    deps.relay.activate = vi.fn(async () => ({ status: "pending" }));
    deps.relay.activation = vi.fn(async () => ({ status: "pending" }));
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("surfaces the preflight denial and does not broadcast", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.preflight.mockRejectedValue(
      new Error("PreflightBlocked:sponsor willPay false"),
    );
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("PreflightBlocked");
    expect(result.message).toContain("sponsor willPay false");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("rechecks the slot after preflight and before sending", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.slotState.mockResolvedValueOnce(0n).mockResolvedValueOnce(1n);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("SlotTaken");
    expect(rpc.preflight).toHaveBeenCalledOnce();
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("rechecks the signed offer after preflight", async () => {
    const { deps, rpc } = makeDependencies({
      verifyOffer: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(["OFFER_EXPIRED"]),
    });
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.reason).toBe("OfferExpired");
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });

  it("keeps a successful receipt unconfirmed when evidence validity is unknown", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.evidence.mockResolvedValue({
      ...validEvidence,
      validity: "UNKNOWN",
    } as TxEvidence);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(result.reason).toBe("UNKNOWN");
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("keeps a successful receipt unconfirmed when its status is not matched", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.evidence.mockResolvedValue({
      ...validEvidence,
      eventStatus: "UNKNOWN",
    } as TxEvidence);
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("failed");
    expect(rpc.evidence).toHaveBeenCalledOnce();
  });

  it("removes pending storage only after evidence is valid", async () => {
    const { deps, memory } = makeDependencies();
    const result = await runBooking(deps, makeInput(), () => undefined);

    expect(result.step).toBe("confirmed");
    expect(memory.size).toBe(0);
  });

  it("emits the live sending and confirming stages in order", async () => {
    const { deps } = makeDependencies();
    const stages: string[] = [];
    await runBooking(deps, makeInput(), (state) => stages.push(state.step));

    expect(stages).toContain("preflight");
    expect(stages.indexOf("sending")).toBeLessThan(
      stages.indexOf("confirming"),
    );
    expect(stages.at(-1)).toBe("confirmed");
  });
});

describe("resumeBooking", () => {
  it("restores a pending hash without broadcasting another booking", async () => {
    const { deps, rpc, memory } = makeDependencies();
    const input = makeInput();
    memory.set(
      `fairslot.pending-booking:${input.owner.address.toLowerCase()}:7`,
      JSON.stringify(
        {
          hash,
          owner: input.owner.address,
          offer,
          shopSignature: input.shopSignature,
          sessionAddress: key.address,
          broadcastAt: 1_900_000_000_000,
        },
        (_key, value: unknown) =>
          typeof value === "bigint" ? value.toString() : value,
      ),
    );
    rpc.receipt.mockResolvedValue(null);

    const restored = readPendingBooking(deps.storage, input.owner.address, 7n);
    const result = await resumeBooking(deps, input, () => undefined);

    expect(restored?.hash).toBe(hash);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN", hash });
    expect(rpc.sendBook).not.toHaveBeenCalled();
  });
});
