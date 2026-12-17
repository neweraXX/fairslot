import { describe, expect, it } from "vitest";
import type { TxEvidence } from "@sdk/evidence";
import { readCompletedBooking, readPendingBooking, resumeBooking, runBooking } from "./booking";
import { bookingId, bookedEvent, hash, makeDependencies, makeInput,
  ownerAccount, validEvidence } from "./booking.fixture";

describe("booking transaction outcomes", () => {
  it("keeps the original hash and owner if receipt RPC throws after send", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.receipt.mockRejectedValue(new Error("network unavailable"));
    const result = await runBooking(deps, makeInput(), () => undefined);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN", hash,
      owner: ownerAccount.address, receiptStatus: "pending" });
    expect(readPendingBooking(deps.storage, ownerAccount.address, 7n)?.hash).toBe(hash);
    await runBooking(deps, makeInput(), () => undefined);
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("keeps a successful receipt checking when evidence RPC throws", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.evidence.mockRejectedValue(new Error("RPC unavailable"));
    const result = await runBooking(deps, makeInput(), () => undefined);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN", hash,
      owner: ownerAccount.address, receiptStatus: "success" });
    expect(readPendingBooking(deps.storage, ownerAccount.address, 7n)).not.toBeNull();
  });

  it("keeps mismatched event or evidence checking, then resumes the same hash", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.receipt.mockResolvedValueOnce({ status: "success", blockNumber: 101n,
      events: [{ ...bookedEvent, args: { bookingId, owner: "0x0000000000000000000000000000000000000000" } }] });
    const mismatch = await runBooking(deps, makeInput(), () => undefined);
    expect(mismatch).toMatchObject({ reason: "UNKNOWN", hash, receiptStatus: "success" });
    rpc.evidence.mockResolvedValueOnce({ ...validEvidence, eventStatus: "INVALID" } as TxEvidence);
    const evidenceMismatch = await resumeBooking(deps, makeInput(), () => undefined);
    expect(evidenceMismatch).toMatchObject({ reason: "UNKNOWN", hash,
      receiptStatus: "success" });
    const confirmed = await resumeBooking(deps, makeInput(), () => undefined);
    expect(confirmed).toMatchObject({ step: "confirmed", bookingId, hash,
      owner: ownerAccount.address, receiptStatus: "success" });
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("ends a known revert with its hash and clears pending even if evidence RPC fails", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.receipt.mockResolvedValue({ status: "reverted", blockNumber: 101n, events: [] });
    rpc.evidence.mockRejectedValue(new Error("RPC unavailable"));
    const result = await runBooking(deps, makeInput(), () => undefined);
    expect(result).toMatchObject({ step: "failed", hash, owner: ownerAccount.address,
      receiptStatus: "reverted", reason: "APPROVED_APP_REVERT" });
    expect(readPendingBooking(deps.storage, ownerAccount.address, 7n)).toBeNull();
  });

  it("restores skipped steps and never broadcasts while receipt is absent", async () => {
    const { deps, rpc } = makeDependencies();
    rpc.receipt.mockResolvedValue(null);
    await runBooking(deps, makeInput(), () => undefined);
    const states: Array<{ skipped?: string[] }> = [];
    const restored = await resumeBooking(deps, makeInput(), (state) => states.push(state));
    expect(restored).toMatchObject({ reason: "UNKNOWN", hash,
      skipped: ["claim", "permit"], receiptStatus: "pending" });
    expect(states[0]?.skipped).toEqual(["claim", "permit"]);
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("reconstructs confirmed from the completed marker and chain evidence", async () => {
    const { deps, rpc } = makeDependencies();
    expect((await runBooking(deps, makeInput(), () => undefined)).step).toBe("confirmed");
    expect(readPendingBooking(deps.storage, ownerAccount.address, 7n)).toBeNull();
    expect(readCompletedBooking(deps.storage, ownerAccount.address, 7n)?.hash).toBe(hash);
    const restored = await resumeBooking(deps, makeInput(), () => undefined);
    expect(restored).toMatchObject({ step: "confirmed", hash, bookingId });
    expect(rpc.receipt).toHaveBeenCalledTimes(2);
    expect(rpc.sendBook).toHaveBeenCalledOnce();
  });

  it("returns a retryable no-hash failure when no transaction is stored", async () => {
    const { deps, rpc } = makeDependencies();
    const result = await resumeBooking(deps, makeInput(), () => undefined);
    expect(result).toMatchObject({ step: "failed", reason: "UNKNOWN" });
    expect(result.hash).toBeUndefined();
    expect(result.message).toContain("No booking transaction");
    expect(rpc.receipt).not.toHaveBeenCalled();
  });

  it("books again when the same offer was booked and cancelled earlier in this session", async () => {
    const { deps, rpc } = makeDependencies();
    const first = await runBooking(deps, makeInput(), () => undefined);
    expect(first).toMatchObject({ step: "confirmed", hash });
    expect(readCompletedBooking(deps.storage, ownerAccount.address, 7n)).not.toBeNull();
    const second = await runBooking(deps, makeInput(), () => undefined);
    expect(second.step).toBe("confirmed");
    expect(rpc.sendBook).toHaveBeenCalledTimes(2);
  });
});
