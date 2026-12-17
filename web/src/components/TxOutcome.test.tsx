import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TxOutcome } from "./TxOutcome";
import type { TxStatus } from "../ui/bookingEvidence";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const hash = `0x${"a".repeat(64)}`;

describe("transaction outcome", () => {
  it.each(["pending", "checking", "confirmed", "unknown", "failed"] as TxStatus[])(
    "renders %s without a false success indicator", (status) => {
      render(<TxOutcome kind="rate" status={status} title={`Rating ${status}`} summary="Status detail"
        txHash={hash} blockNumber={status === "confirmed" ? "123" : null}
        blockTime={null} feeLine="Network fee not verified yet"
        sponsorLine="Sponsor payment not verified yet" copied="" onCopy={vi.fn()} />);
      expect(screen.getByRole("heading", { name: `Rating ${status}` })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /View transaction on Pharosscan/ })).toBeInTheDocument();
      expect(screen.getByText("Time not read")).toBeInTheDocument();
      expect(document.querySelector(".tx-status-confirmed") !== null).toBe(status === "confirmed");
      expect(document.querySelector(".tx-status svg.lucide-check") !== null).toBe(status === "confirmed");
    },
  );
  it("reports copy failure without claiming success", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: {
      writeText: vi.fn().mockRejectedValue(new Error("denied")),
    } });
    const onCopy = vi.fn();
    render(<TxOutcome kind="book" status="unknown" title="Unknown" summary="Check status"
      txHash={hash} feeLine="Network fee not verified yet" sponsorLine="Unknown"
      copied="" onCopy={onCopy} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy transaction hash" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy transaction hash" }))
      .toHaveTextContent("Copy failed"));
    expect(onCopy).not.toHaveBeenCalled();
  });
});
