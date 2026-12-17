import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BookingRecord, FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import { RatingPanel, ratingAvailability, type RatingPanelProps } from "./RatingPanel";
import { readRatedStars } from "../lib/flows/live/reads";
import { pendingRateKey } from "../lib/flows/rate";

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
const confirmedFlow = (stars = 4) => ({ step: "confirmed", hash, bookingId: id, evidence: {
  hash, status: 1, validity: "VALID", eventStatus: "MATCHED", blockNumber: "123",
  blockTimestamp: "1800000000", events: [{ name: "Rated", address: other,
    args: { bookingId: id, owner, stars } }],
} }) as unknown as FlowState;
afterEach(() => { cleanup(); sessionStorage.clear(); vi.mocked(readRatedStars).mockResolvedValue(4); });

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
  it("supports arrow keys and Space in the labeled radio group", async () => {
    const user = userEvent.setup();
    view({ stars: 3 });
    expect(screen.getByRole("radiogroup", { name: "Rating from 1 to 5 stars" })).toBeInTheDocument();
    screen.getByRole("radio", { name: "3 stars" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(props.onStars).toHaveBeenCalledWith(5);
    screen.getByRole("radio", { name: "2 stars" }).focus();
    await user.keyboard(" ");
    expect(props.onStars).toHaveBeenCalledWith(2);
  });
  it("shows the recorded number of stars", () => {
    view({ record: { ...record, rated: true }, ratedStars: 4 });
    expect(screen.getByText("4 of 5 stars")).toBeInTheDocument();
    expect(screen.getByText("Your rating is recorded on-chain.")).toBeInTheDocument();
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
  it("shows confirmed event stars, block, time, link, hash and unverified fee", () => {
    view({ stars: 5, flow: confirmedFlow() });
    expect(screen.getByRole("heading", { name: "Your rating: 4 of 5 stars" })).toBeInTheDocument();
    expect(screen.getByText("123")).toBeInTheDocument();
    expect(screen.getByText("Network fee not verified yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy transaction hash" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Pharosscan/ })).toHaveAttribute("href",
      `https://atlantic.pharosscan.xyz/tx/${hash}`);
  });
  it("does not invent stars when the rated event cannot be read", async () => {
    vi.mocked(readRatedStars).mockRejectedValueOnce(new Error("RPC failed"));
    view({ record: { ...record, rated: true } });
    await waitFor(() => expect(screen.getByText("You rated this booking")).toBeInTheDocument());
    expect(screen.queryByText(/unknown of 5/)).not.toBeInTheDocument();
  });
  it("does not confirm a mismatched event or evidence", () => {
    const invalid = confirmedFlow() as FlowState;
    invalid.evidence!.events![0].args.owner = other;
    view({ stars: 5, flow: invalid });
    expect(screen.queryByRole("heading", { name: "Your rating: 4 of 5 stars" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rating confirmation unknown" })).toBeInTheDocument();
    expect(screen.queryByText("Confirmed")).not.toBeInTheDocument();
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
    sessionStorage.setItem(pendingRateKey(owner, id), JSON.stringify({ hash }));
    rerender(<RatingPanel {...props} stars={3}
      flow={{ step: "failed", reason: "UNKNOWN", hash }} />);
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    expect(props.onCheck).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeDisabled();
  });
  it("shows sending and confirming steps", () => {
    const { rerender } = view({ stars: 3, flow: { step: "sending" } });
    expect(screen.getByRole("status")).toHaveTextContent("Sending");
    rerender(<RatingPanel {...props} stars={3} flow={{ step: "confirming", hash }} />);
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Confirming on-chain");
  });
  it.each([
    ["verifyingOffer", "Preparing your session"],
    ["ensuringSessionKey", "Preparing your session"],
    ["bookIntent", "Sign rating"],
    ["preflight", "Checking before sending"],
    ["sending", "Sending"],
  ] as const)("labels %s correctly", (step, label) => {
    view({ stars: 3, flow: { step } });
    expect(screen.getByRole("status")).toHaveTextContent(label);
  });
  it("keeps a restored pending rating locked while confirmation resumes", () => {
    sessionStorage.setItem(pendingRateKey(owner, id), JSON.stringify({ hash }));
    view({ stars: 4, flow: { step: "idle" } });
    expect(screen.getByText("Waiting for your earlier rating to confirm.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rating sent, awaiting confirmation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Check status" })).not.toBeInTheDocument();
  });
  it("shows known revert and enables retry", () => {
    view({ stars: 4, flow: { step: "failed", reason: "APPROVED_APP_REVERT" } });
    expect(screen.getByRole("status")).toHaveTextContent("Rating transaction failed");
    expect(screen.getByRole("button", { name: "Submit rating" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Check status" })).not.toBeInTheDocument();
  });
  it("never shows raw wallet or preflight errors", () => {
    const { rerender } = view({ flow: { step: "failed", reason: "AccountChanged",
      message: "AccountChanged: 0xsecret" } });
    expect(screen.queryByText(/0xsecret/)).not.toBeInTheDocument();
    rerender(<RatingPanel {...props} flow={{ step: "failed", reason: "PreflightBlocked",
      message: "RPC details secret" }} />);
    expect(screen.queryByText(/RPC details secret/)).not.toBeInTheDocument();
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
