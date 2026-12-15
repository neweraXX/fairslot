import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CancelEvidence } from "./CancelEvidence";
import type { TxEvidence } from "@sdk/evidence";

const evidence = {
  status: 1,
  events: [{ name: "CustomerCancelled", address: "0x", args: {} }],
  ownerTokenBalanceBefore: "45000000",
  ownerTokenBalanceAfter: "50000000",
  payerField: "designated sponsor (tx field)",
  attributionLabel: "INFERRED",
  feeAttribution: "INFERRED",
} as unknown as TxEvidence;

describe("cancellation refund evidence", () => {
  it("shows the refund event, balances, payer, attribution and copyable hash", () => {
    render(
      <CancelEvidence
        hash={`0x${"a".repeat(64)}`}
        evidence={evidence}
        copied=""
        onCopy={() => undefined}
      />,
    );

    expect(screen.getByText("Receipt status: success")).toBeInTheDocument();
    expect(screen.getByText("CustomerCancelled event: verified")).toBeInTheDocument();
    expect(screen.getByText("O sUSD before: 45000000")).toBeInTheDocument();
    expect(screen.getByText("O sUSD after: 50000000")).toBeInTheDocument();
    expect(screen.getByText("Payer: designated sponsor (tx field)")).toBeInTheDocument();
    expect(screen.getByText("Fee attribution: INFERRED")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy cancellation transaction hash" }),
    ).toBeInTheDocument();
  });
});
