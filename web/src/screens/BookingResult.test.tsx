import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Address, Hex } from "viem";
import type { TxEvidence } from "@sdk/evidence";
import { BookingResult } from "./BookingResult";
import { config } from "../config";
import { StatusRegion } from "../components/StatusRegion";
import type { Slot } from "../ui/format";

afterEach(() => { cleanup(); location.hash = "#/"; vi.unstubAllGlobals(); });

const bookingId = `0x${"b".repeat(64)}` as Hex;
const hash = `0x${"a".repeat(64)}` as Hex;
const owner = "0x1111111111111111111111111111111111111111" as Address;
const slot: Slot = { id: "room-1", room: "Room 1", start: 1800000000,
  end: 1800001800, cancelBy: 1799998800, offerHash: hash };

function evidence(): TxEvidence {
  return {
    hash, status: 1, validity: "VALID", eventStatus: "MATCHED",
    blockNumber: "1", blockHash: hash, blockTimestamp: "1800000000",
    transactionIndex: 0, chainId: 688689,
    txType: "0x53", to: "0x2222222222222222222222222222222222222222",
    gasUsed: "21000", gasLimit: "100000", effectiveGasPrice: "1", feeWei: "21000",
    reservationUpperBoundWei: "100000", balanceScope: "whole_block", snapshotErrors: [],
    bookCodeHash: hash, tokenCodeHash: hash, codeHash: hash,
    validityReasons: [], eventErrors: [], outcome: "SUCCESS", classifier: "SUCCESS",
    classifierReason: "Receipt and booking event matched.",
    events: [{ name: "Booked", address: "0x2222222222222222222222222222222222222222",
      args: { bookingId, owner, start: BigInt(slot.start), end: BigInt(slot.end),
        cancelBy: BigInt(slot.cancelBy), deposit: 5000000n } }],
    from: "0x3333333333333333333333333333333333333333",
    payer: "0x4444444444444444444444444444444444444444",
    payerField: "designated sponsor (tx field)", feeAttribution: "INFERRED_FROM_BALANCE",
    ownerBalanceBefore: "0", ownerBalanceAfter: "0",
    ownerTokenBalanceBefore: "50000000", ownerTokenBalanceAfter: "45000000",
    senderBalanceBefore: "1000000000000000000", senderBalanceAfter: "1000000000000000000",
  };
}

function receipt(overrides: Partial<TxEvidence> = {}) {
  const onCopy = vi.fn();
  render(<BookingResult bookingId={bookingId} owner={owner} slot={slot} hash={hash}
    evidence={{ ...evidence(), ...overrides }} depositHeld="5 sUSD" copied="" onCopy={onCopy} />);
  return onCopy;
}

describe("booking result evidence", () => {
  it.each([
    { status: null }, { validity: "UNKNOWN" }, { eventStatus: "UNKNOWN" },
    { events: [] }, { events: [{ name: "Booked", args: { bookingId, owner, start: 1n } }] },
  ] as Partial<TxEvidence>[]) ("does not confirm without verified matching evidence %#", (change) => {
    receipt(change);
    expect(screen.queryByRole("heading", { name: "Booking confirmed" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Booking status unknown|Checking booking result/ }))
      .toBeInTheDocument();
  });
  it("does not confirm without any evidence", () => {
    render(<BookingResult bookingId={bookingId} owner={owner} slot={slot} hash={hash}
      copied="" onCopy={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: "Booking confirmed" })).not.toBeInTheDocument();
  });
  it("does not announce confirmation from a step without evidence", () => {
    render(<StatusRegion flow={{ step: "confirmed", hash }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Confirmation unknown");
    expect(screen.getByRole("status")).not.toHaveTextContent("Booking confirmed");
  });
  it("shows unknown rather than zero for missing balance snapshots", () => {
    receipt({ ownerBalanceBefore: null, ownerBalanceAfter: null,
      ownerTokenBalanceBefore: null, ownerTokenBalanceAfter: null,
      senderBalanceBefore: null, senderBalanceAfter: null });
    expect(screen.getByText("Network fee not verified yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getAllByText("unknown → unknown")).toHaveLength(3);
    expect(screen.queryByText(/transaction: 0 PROS/)).not.toBeInTheDocument();
  });
  it("uses the verified Booked deposit when the record is not loaded yet", () => {
    render(<BookingResult bookingId={bookingId} owner={owner} slot={slot} hash={hash}
      evidence={evidence()} copied="" onCopy={vi.fn()} />);
    expect(screen.getByText("5 sUSD", { selector: "dd" })).toBeInTheDocument();
  });
  it("shows block, fee, explorer link and copy controls", async () => {
    const onCopy = receipt();
    expect(screen.getByText("Network fee you paid for this transaction: 0 PROS"))
      .toBeInTheDocument();
    expect(screen.getByText("1", { selector: "dd" })).toBeInTheDocument();
    expect(screen.queryByText("Time not read")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText("50 → 45")).toBeInTheDocument();
    expect(screen.getByText("1,000,000,000,000,000,000 wei → 1,000,000,000,000,000,000 wei"))
      .toBeInTheDocument();
    expect(screen.getByText(/internal transfers cannot be excluded/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /View transaction on Pharosscan/ });
    expect(link).toHaveAttribute("href", `${config.explorerUrl}/tx/${hash}`);
    expect(link).toHaveAttribute("target", "_blank");
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Copy booking id" }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith(bookingId));
    expect(writeText).toHaveBeenCalledWith(bookingId);
    expect(screen.getByRole("button", { name: "Copy booking id" })).toHaveTextContent("Copied");
    fireEvent.click(screen.getByRole("button", { name: "Copy evidence JSON" }));
    expect(onCopy).toHaveBeenCalledWith(expect.stringContaining('"ownerBalanceBefore": "0"'));
  });
  it("explains UNKNOWN attribution and routes both actions", () => {
    receipt({ feeAttribution: "UNKNOWN" });
    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText(/Available evidence cannot attribute/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage booking" }));
    expect(location.hash).toBe(`#/booking/${bookingId}`);
    fireEvent.click(screen.getByRole("button", { name: "Book another time" }));
    expect(location.hash).toBe("#/");
  });
  it("keeps confirmation when the block time could not be read", () => {
    receipt({ blockTimestamp: null });
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(screen.getByText("Time not read")).toBeInTheDocument();
  });
  it("does not turn a reverted receipt green", () => {
    receipt({ status: 0 });
    expect(screen.getByRole("heading", { name: "Booking transaction failed" })).toBeInTheDocument();
    expect(screen.queryByText("Confirmed", { selector: ".tx-status" })).not.toBeInTheDocument();
  });
});
