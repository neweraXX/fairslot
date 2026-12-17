import { describe, expect, it, vi } from "vitest";
import type { TxEvidence } from "@sdk/evidence";
import { runBooking } from "./booking";
import { bookingId, bookedEvent, key, makeDependencies, makeInput,
  validEvidence } from "./booking.fixture";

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
    expect(memory.size).toBe(1);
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
