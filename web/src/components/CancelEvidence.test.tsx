import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CancelEvidence } from "./CancelEvidence";
import type { TxEvidence } from "@sdk/evidence";

const hash = `0x${"a".repeat(64)}` as const;
const evidence = {
  hash, status: 1, validity: "VALID", eventStatus: "MATCHED",
  events: [{ name: "CustomerCancelled", address: "0x", args: {} }],
  ownerTokenBalanceBefore: "45000000", ownerTokenBalanceAfter: "50000000",
  ownerBalanceBefore: "0", ownerBalanceAfter: "0",
  payerField: "designated sponsor (tx field)", feeAttribution: "INFERRED_FROM_BALANCE",
} as unknown as TxEvidence;

describe("cancellation refund evidence", () => {
  it("formats real balances and links the verified transaction", () => {
    render(<CancelEvidence hash={hash} evidence={evidence} copied="" onCopy={() => undefined} />);
    expect(screen.getAllByText("Refunded")).toHaveLength(2);
    expect(screen.getByText("45 → 50")).toBeInTheDocument();
    expect(screen.getByText("0 → 0")).toBeInTheDocument();
    expect(screen.getByText(/inferred from whole-block balance/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View transaction on Pharosscan/ }))
      .toHaveAttribute("href", `https://atlantic.pharosscan.xyz/tx/${hash}`);
    expect(screen.getByText("Technical details")).toBeInTheDocument();
  });

  it("keeps absent balances unknown and does not claim a refund without the event", () => {
    render(<CancelEvidence hash={hash} evidence={{
      ...evidence, events: [], ownerBalanceBefore: null, ownerBalanceAfter: null,
      ownerTokenBalanceBefore: null, ownerTokenBalanceAfter: null,
    }} copied="" onCopy={() => undefined} />);
    expect(screen.getByText("Refund status unknown")).toBeInTheDocument();
    expect(screen.getAllByText("unknown → unknown")).toHaveLength(2);
  });
});
