import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { ManageBooking, cancelAvailability, type ManageBookingProps } from "./ManageBooking";

const owner = "0x1111111111111111111111111111111111111111" as const;
const other = "0x2222222222222222222222222222222222222222" as const;
const now = BigInt(Math.floor(Date.now() / 1000));
const record: BookingRecord = {
  owner, state: 1, amount: 5_000_000n, cancelBy: now + 600n, end: now + 3600n,
};
const wallet = { address: owner } as unknown as WalletConnection;
const defaults: ManageBookingProps = {
  state: "FUNDED", record, latestTimestamp: now, blockNumber: 123n, wallet,
  id: `0x${"b".repeat(64)}`, onCopy: vi.fn(), copied: "",
  onCancelled: vi.fn(), onRefresh: vi.fn(), flow: { step: "idle" },
};
const view = (changes: Partial<ManageBookingProps> = {}) =>
  render(<ManageBooking {...defaults} {...changes} />);

afterEach(cleanup);

describe("booking cancellation availability", () => {
  it.each([
    ["FUNDED", wallet, now, null],
    ["CUSTOMER_CANCELLED", wallet, now, "This booking was cancelled."],
    ["SHOP_CANCELLED", wallet, now, "This booking was cancelled."],
    ["SETTLED", wallet, now, "This booking has settled."],
    ["FUNDED", { address: other } as unknown as WalletConnection, now, "Connect the booking wallet."],
    ["FUNDED", wallet, now + 600n, "Free cancellation deadline passed."],
    ["FUNDED", wallet, null, "Latest block is unavailable. Refresh."],
  ])("%s with wallet and block condition", (state, activeWallet, timestamp, reason) => {
    expect(cancelAvailability({ ...defaults, state, wallet: activeWallet,
      latestTimestamp: timestamp })).toBe(reason);
  });

  it("shows formatted deposit, copy fields and sync block", () => {
    view();
    expect(screen.getByText("5 sUSD")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeEnabled();
    expect(screen.getByText("synced to block 123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy booking id" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy refund to" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Re-read from chain" }));
    expect(defaults.onRefresh).toHaveBeenCalled();
  });

  it("uses block time for deadline and allows cancellation with a stale head", () => {
    view({ latestTimestamp: now - 120n, record: { ...record, cancelBy: now + 60n } });
    expect(screen.getByText("Latest block looks stale")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("shows one reason when deadline passed", () => {
    view({ latestTimestamp: record.cancelBy });
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeDisabled();
    expect(screen.getAllByText("Free cancellation deadline passed.")).toHaveLength(1);
  });

  it("warns within two minutes without disabling", () => {
    view({ latestTimestamp: record.cancelBy - 119n });
    expect(screen.getByText(/may not confirm in time/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeEnabled();
  });

  it("keeps deep link read only when disconnected and offers wallet choice", () => {
    view({ wallet: null, connect: vi.fn(async () => undefined) });
    expect(screen.getByText("Connect the wallet that made this booking to manage it")).toBeInTheDocument();
    expect(screen.getByText("5 sUSD")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel & refund/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
  });

  it("hides cancellation for another wallet", () => {
    view({ wallet: { address: other } as unknown as WalletConnection });
    expect(screen.getByText("This booking belongs to another wallet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel & refund/ })).not.toBeInTheDocument();
  });
});

describe("cancellation confirmation", () => {
  it("focuses Keep booking, closes back to trigger, and never calls window.confirm", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm");
    const user = userEvent.setup();
    view();
    const trigger = screen.getByRole("button", { name: "Cancel & refund 5 sUSD" });
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cancel this booking?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep booking" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Keep booking" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(nativeConfirm).not.toHaveBeenCalled();
    nativeConfirm.mockRestore();
  });

  it("locks the dialog while cancellation is sending", async () => {
    const user = userEvent.setup();
    const { rerender } = view();
    await user.click(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancel" }));
    expect(defaults.onCancelled).toHaveBeenCalled();
    rerender(<ManageBooking {...defaults} flow={{ step: "sending" }} />);
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep booking" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
