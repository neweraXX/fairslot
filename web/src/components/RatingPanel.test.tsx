import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { RatingPanel, ratingAvailability, type RatingPanelProps } from "./RatingPanel";

vi.mock("../lib/flows/live/reads", () => ({ readRatedStars: vi.fn(async () => 4) }));
const owner = "0x1111111111111111111111111111111111111111" as const;
const other = "0x2222222222222222222222222222222222222222" as const;
const id = `0x${"b".repeat(64)}` as const;
const hash = `0x${"a".repeat(64)}` as const;
const wallet = { address: owner } as unknown as WalletConnection;
const record: BookingRecord = { owner, state: 1, rated: false, amount: 5n,
  cancelBy: 90n, end: 100n, shop: other };
const props: RatingPanelProps = { id, record, state: "FUNDED", timestamp: 100n,
  blockNumber: 200n, wallet, flow: { step: "idle" }, stars: 0, comment: "",
  onStars: vi.fn(), onComment: vi.fn(), onSubmit: vi.fn(), onCheck: vi.fn(),
  copied: "", onCopy: vi.fn() };
const view = (changes: Partial<RatingPanelProps> = {}) => render(<RatingPanel {...props} {...changes} />);
afterEach(cleanup);

describe("rating eligibility and form", () => {
  it.each([
    ["FUNDED", 99n, wallet, false, "early"],
    ["FUNDED", 100n, wallet, false, "ready"],
    ["SETTLED", 100n, wallet, false, "ready"],
    ["SHOP_CANCELLED", 1n, wallet, false, "ready"],
    ["FUNDED", 100n, wallet, true, "rated"],
    ["FUNDED", 100n, null, false, "hidden"],
    ["FUNDED", 100n, { address: other } as unknown as WalletConnection, false, "hidden"],
    ["CUSTOMER_CANCELLED", 100n, wallet, false, "hidden"],
  ] as const)("%s at %s -> %s", (state, timestamp, activeWallet, rated, expected) => {
    expect(ratingAvailability({ record: { ...record, rated }, state,
      timestamp, wallet: activeWallet })).toBe(expected);
  });
  it("shows the end time before the rating window", () => {
    view({ timestamp: 99n });
    expect(screen.getByText(/You can rate after/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit rating" })).not.toBeInTheDocument();
  });
  it("shows the shop cancellation label immediately and hides the form for other wallets", () => {
    const { rerender } = view({ state: "SHOP_CANCELLED", timestamp: 1n });
    expect(screen.getByText("Review after shop cancellation")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeInTheDocument();
    rerender(<RatingPanel {...props} wallet={null} />);
    expect(screen.queryByRole("button", { name: "Submit rating" })).not.toBeInTheDocument();
    rerender(<RatingPanel {...props} wallet={{ address: other } as unknown as WalletConnection} />);
    expect(screen.queryByRole("button", { name: "Submit rating" })).not.toBeInTheDocument();
  });
  it("selects a star and counts comment characters", () => {
    const { rerender } = view();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "5 stars" }));
    expect(props.onStars).toHaveBeenCalledWith(5);
    fireEvent.change(screen.getByLabelText(/Comment/), { target: { value: "Hello 🌟" } });
    expect(props.onComment).toHaveBeenCalledWith("Hello 🌟");
    rerender(<RatingPanel {...props} stars={5} comment="Hello 🌟" />);
    expect(screen.getByText("7/280")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeEnabled();
  });
  it("shows the recorded number of stars", () => {
    view({ record: { ...record, rated: true }, ratedStars: 4 });
    expect(screen.getByText("4 of 5 stars")).toBeInTheDocument();
    expect(screen.getByText("Thanks, your rating is recorded on-chain")).toBeInTheDocument();
  });
  it("loads the recorded stars from the Rated event", async () => {
    view({ record: { ...record, rated: true } });
    await waitFor(() => expect(screen.getByText("4 of 5 stars")).toBeInTheDocument());
  });
  it("limits a comment to 280 Unicode characters", () => {
    view();
    fireEvent.change(screen.getByLabelText(/Comment/), {
      target: { value: "🌟".repeat(281) },
    });
    expect(props.onComment).toHaveBeenCalledWith("🌟".repeat(280));
  });
  it("shows confirmed evidence and unknown PROS when unavailable", () => {
    view({ stars: 5, flow: { step: "confirmed", hash, evidence: {
      ownerBalanceBefore: undefined, ownerBalanceAfter: undefined,
    } } as unknown as FlowState });
    expect(screen.getByText("unknown → unknown", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Pharosscan/ })).toHaveAttribute("href",
      `https://atlantic.pharosscan.xyz/tx/${hash}`);
  });
});

describe("rating progress and recovery", () => {
  it.each([
    ["RatingNotAllowed:WrongBookingOwner", "This booking belongs to another wallet."],
    ["RatingNotAllowed:BookingDataUnavailable", "Booking details are unavailable."],
    ["RatingNotAllowed:WrongState", "cannot be rated in its current state"],
    ["RatingNotAllowed:TooEarly", "You can rate after the booking ends."],
    ["RatingNotAllowed:BadStars", "Choose a rating from 1 to 5 stars."],
  ])("maps %s", (message, copy) => {
    view({ flow: { step: "failed", reason: "RatingNotAllowed", message } });
    expect(screen.getByRole("status").textContent).toContain(copy);
  });
  it("shows sign again after rejection and checks an unknown hash without resubmitting", () => {
    const { rerender } = view({ stars: 3, flow: { step: "failed", reason: "UserRejected" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign again" }));
    expect(props.onSubmit).toHaveBeenCalled();
    rerender(<RatingPanel {...props} stars={3}
      flow={{ step: "failed", reason: "UNKNOWN", hash }} />);
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    expect(props.onCheck).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeDisabled();
  });
  it("shows sending and confirming steps", () => {
    const { rerender } = view({ stars: 3, flow: { step: "sending" } });
    expect(screen.getByRole("status")).toHaveTextContent("Send transaction");
    rerender(<RatingPanel {...props} stars={3} flow={{ step: "confirming", hash }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Confirm on-chain");
  });
  it.each([
    ["AlreadyRated", "already rated"],
    ["CommentTooLong", "280 characters"],
    ["RelayBusy", "Retrying shortly"],
  ] as const)("explains %s", (reason, text) => {
    view({ flow: { step: "failed", reason } });
    expect(screen.getByRole("status").textContent).toContain(text);
  });
  it("offers a manual retry when automatic relay retries are exhausted", () => {
    view({ stars: 4, flow: { step: "failed", reason: "RelayBusy",
      message: "RelayBusy: automatic retry limit reached" } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onSubmit).toHaveBeenCalled();
  });
});
