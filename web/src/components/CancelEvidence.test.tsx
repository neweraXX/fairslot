import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CancelEvidence } from "./CancelEvidence";
import type { TxEvidence } from "@sdk/evidence";

const hash = `0x${"a".repeat(64)}` as const;
const bookingId = `0x${"b".repeat(64)}` as const;
const owner = "0x1111111111111111111111111111111111111111";
afterEach(cleanup);
const evidence = {
  hash, blockNumber: "123", blockTimestamp: "1800000000", status: 1,
  validity: "VALID", eventStatus: "MATCHED",
  events: [
    { name: "CustomerCancelled", address: "0x", args: { bookingId, owner } },
    { name: "Transfer", address: "0x", args: { to: owner, value: 5000000n } },
  ],
  ownerTokenBalanceBefore: "45000000", ownerTokenBalanceAfter: "50000000",
  ownerBalanceBefore: "0", ownerBalanceAfter: "0",
  payerField: "designated sponsor (tx field)", feeAttribution: "INFERRED_FROM_BALANCE",
  from: "0x3333333333333333333333333333333333333333",
  payer: "0x4444444444444444444444444444444444444444",
} as unknown as TxEvidence;

describe("cancellation refund evidence", () => {
  it("formats real balances and links the verified transaction", () => {
    render(<CancelEvidence hash={hash} bookingId={bookingId} evidence={evidence}
      copied="" onCopy={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Cancelled and refunded 5 sUSD" })).toBeInTheDocument();
    expect(screen.getByText("Refunded")).toBeInTheDocument();
    expect(screen.getByText("123", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy refund to" })).toBeInTheDocument();
    expect(screen.getByText("Sent")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText("45 → 50")).toBeInTheDocument();
    expect(screen.getByText("0 → 0")).toBeInTheDocument();
    expect(screen.getByText(/Inferred from whole-block balance/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View transaction on Pharosscan/ }))
      .toHaveAttribute("href", `https://atlantic.pharosscan.xyz/tx/${hash}`);
    expect(screen.getByText("Technical details")).toBeInTheDocument();
  });

  it("keeps absent balances unknown and does not claim a refund without the event", () => {
    render(<CancelEvidence hash={hash} bookingId={bookingId} evidence={{
      ...evidence, events: [], ownerBalanceBefore: null, ownerBalanceAfter: null,
      ownerTokenBalanceBefore: null, ownerTokenBalanceAfter: null,
    }} copied="" onCopy={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Refund status unknown" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getAllByText("unknown → unknown")).toHaveLength(2);
  });
  it("does not show a green check when validity fails", () => {
    render(<CancelEvidence hash={hash} bookingId={bookingId}
      evidence={{ ...evidence, validity: "INVALID" }} copied="" onCopy={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Refund status unknown" })).toBeInTheDocument();
    expect(document.querySelector(".tx-status-confirmed")).toBeNull();
  });
});
