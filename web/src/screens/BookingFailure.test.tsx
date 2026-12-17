import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { BookingFailure } from "./BookingFailure";

afterEach(cleanup);
it("does not offer Check status for a known reverted receipt", () => {
  const onRetry = vi.fn();
  const onCheck = vi.fn();
  render(<BookingFailure flow={{ step: "failed", hash: `0x${"a".repeat(64)}`,
    receiptStatus: "reverted" }} countdown={null} onRetry={onRetry} onCheck={onCheck}
    onPick={vi.fn()} onStart={vi.fn()} />);
  expect(screen.getByText("Booking transaction failed. No booking was confirmed.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(onCheck).not.toHaveBeenCalled();
});
