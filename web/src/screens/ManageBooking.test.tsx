import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BookingRecord } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { ManageBooking, cancelAvailability, type ManageBookingProps } from "./ManageBooking";
import { ManageBookingPage } from "./ManageBookingPage";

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

  it("shows deposit and block without inventing a read time or booking start", () => {
    view();
    expect(screen.getByText("5 sUSD")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeEnabled();
    expect(screen.getByText("Booking read at block 123; time not read")).toBeInTheDocument();
    expect(screen.getByText("Not read")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy booking id" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy refund to" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Re-read from chain" }));
    expect(defaults.onRefresh).toHaveBeenCalled();
  });

  it("blocks cancellation when the latest block is old", () => {
    view({ latestTimestamp: now - 120n, record: { ...record, cancelBy: now + 60n } });
    expect(screen.getAllByText("The latest block is old. Read again before cancelling.")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("shows one reason when deadline passed", () => {
    view({ latestTimestamp: record.cancelBy });
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeDisabled();
    expect(screen.getAllByText("Free cancellation deadline passed.")).toHaveLength(1);
  });

  it("warns within two minutes without disabling", () => {
    view({ record: { ...record, cancelBy: now + 119n } });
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

  it("closes dialog, shows immediate progress, and locks another send", async () => {
    const user = userEvent.setup();
    const { rerender } = view();
    await user.click(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancel" }));
    expect(defaults.onCancelled).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/Starting cancellation/)).toHaveFocus());
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeDisabled();
    rerender(<ManageBooking {...defaults} flow={{ step: "sending" }} />);
    expect(screen.getByRole("button", { name: "Cancel & refund 5 sUSD" })).toBeDisabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("traps focus, closes with Escape, and returns focus to opener", async () => {
    const user = userEvent.setup();
    view();
    const trigger = screen.getByRole("button", { name: "Cancel & refund 5 sUSD" });
    await user.click(trigger);
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Confirm cancel" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it.each(["loading", "error"])("shows %s read status", (state) => {
    view({ state, record: null, blockNumber: null });
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
      state === "loading" ? "Reading booking from chain" : "Could not read booking");
    expect(screen.queryByRole("button", { name: /Cancel & refund/ })).not.toBeInTheDocument();
  });

  it("shows no booking without inventing a deposit or date", () => {
    view({ state: "NONE", record: null, blockNumber: 123n });
    expect(screen.getByText("No booking found at block 123")).toBeInTheDocument();
    expect(screen.queryByText("0 sUSD")).not.toBeInTheDocument();
  });

  it("keeps an unknown transaction locked and permits a known revert", () => {
    const hash = `0x${"a".repeat(64)}` as `0x${string}`;
    expect(cancelAvailability({ ...defaults, flow: { step: "failed", hash,
      receiptStatus: "pending" } })).toMatch(/Check the cancellation transaction/);
    expect(cancelAvailability({ ...defaults, flow: { step: "failed", hash,
      receiptStatus: "reverted" } })).toBeNull();
  });
});

it("moves focus to the cancellation outcome after a failed send", async () => {
  const hash = `0x${"a".repeat(64)}` as `0x${string}`;
  const props = { ...defaults, headingRef: () => undefined, onCheck: vi.fn() };
  const { rerender, container } = render(<ManageBookingPage {...props} flow={{ step: "sending", hash }} />);
  rerender(<ManageBookingPage {...props} flow={{ step: "failed", hash, reason: "TIMEOUT" }} />);
  await waitFor(() => expect(container.querySelector(".manage-outcome")).toHaveFocus());
  expect(screen.getByText("Confirmation unknown.")).toBeInTheDocument();
});
