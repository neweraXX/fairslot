import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShopStatistics } from "./ShopStatistics";
import { readShopStats, type ShopStats } from "../lib/shopStats";

vi.mock("../lib/shopStats", async (original) => {
  const actual = await original<typeof import("../lib/shopStats")>();
  return { ...actual, readShopStats: vi.fn() };
});
const read = vi.mocked(readShopStats);
const sample: ShopStats = {
  syncedTo: 123n, reviews: 2, stars: [0, 0, 1, 0, 1], average: 4,
  reviewsAfterShopCancellation: 1, bookings: 4, customerCancellations: 1,
  shopCancellations: 1, held: 10_000_000n, refunded: 5_000_000n,
  settledToShop: 4_850_000n, platformFees: 150_000n, withdrawn: 4_850_000n,
  feesWithdrawn: 0n,
};
const empty: ShopStats = { ...sample, reviews: 0, stars: [0, 0, 0, 0, 0], average: null,
  reviewsAfterShopCancellation: 0, bookings: 0, customerCancellations: 0,
  shopCancellations: 0, held: 0n, refunded: 0n, settledToShop: 0n,
  platformFees: 0n, withdrawn: 0n, feesWithdrawn: 0n };
const renderView = () => render(<ShopStatistics headingRef={() => {}} />);
const synced = () => screen.findByText("Synced to block 123");

beforeEach(() => read.mockResolvedValue(sample));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("shop statistics screen", () => {
  it("explains source, sync block and judge link", async () => {
    renderView();
    expect(screen.getByRole("heading", { name: "Lumen Spa statistics" })).toBeInTheDocument();
    expect(screen.getByText("Reconstructed in your browser from Book contract events.")).toBeInTheDocument();
    expect(await synced()).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /How do I know this is real/ })).toHaveAttribute("href", "#/judge");
  });
  it("shows a review average, count, all five buckets and post-cancellation reviews", async () => {
    renderView(); await synced();
    const card = screen.getByRole("heading", { name: "Customer reviews" }).closest("section")!;
    expect(within(card).getByText("4.0")).toBeInTheDocument();
    expect(within(card).getByText("2 reviews")).toBeInTheDocument();
    expect(within(card).getByText("Reviews after a shop cancellation: 1")).toBeInTheDocument();
    expect(card.querySelectorAll(".star-row")).toHaveLength(5);
    expect(within(card).getByText("3 stars").nextElementSibling?.nextElementSibling).toHaveTextContent("1");
    expect(within(card).getByText("4 stars").nextElementSibling?.nextElementSibling).toHaveTextContent("0");
  });
  it("shows bookings, customer-only rate with denominator, and separate shop cancellations", async () => {
    renderView(); await synced();
    const card = screen.getByRole("heading", { name: "Booking activity" }).closest("section")!;
    expect(within(card).getByText("Bookings").nextElementSibling).toHaveTextContent("4");
    expect(within(card).getByText("25.0%")).toBeInTheDocument();
    expect(within(card).getByText("1 of 4 bookings")).toBeInTheDocument();
    expect(within(card).getByText("Cancelled by the shop").nextElementSibling).toHaveTextContent("1");
  });
  it("shows all six money figures as two-decimal sUSD values", async () => {
    renderView(); await synced();
    const amounts = [
      ["Currently held", "10.00 sUSD"], ["Refunded", "5.00 sUSD"],
      ["Settled to the shop", "4.85 sUSD"], ["Platform fees", "0.15 sUSD"],
      ["Withdrawn by the shop", "4.85 sUSD"],
      ["Fees withdrawn by the treasury", "0.00 sUSD"],
    ];
    for (const [label, value] of amounts) {
      expect(screen.getByText(label).nextElementSibling).toHaveTextContent(value);
    }
  });
  it("shows honest empty data", async () => {
    read.mockResolvedValueOnce(empty);
    renderView(); await synced();
    expect(screen.getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.getByText("0 reviews")).toBeInTheDocument();
    expect(screen.getByText("No bookings yet")).toBeInTheDocument();
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
  });
  it("shows progress and skeletons while scanning, with refresh disabled", async () => {
    let resolve!: (value: ShopStats) => void;
    read.mockImplementationOnce((progress) => { progress?.(105n, 123n);
      return new Promise<ShopStats>((done) => { resolve = done; }); });
    const { container } = renderView();
    expect(await screen.findByText("Scanned to block 105 of 123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(container.querySelectorAll(".stats-skeleton > div")).toHaveLength(3);
    expect(screen.queryByText("0 reviews")).not.toBeInTheDocument();
    resolve(sample); await synced();
  });
  it("keeps every figure unknown after a partial read and offers retry", async () => {
    read.mockRejectedValueOnce(new Error("RPC unavailable"));
    renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not read all events");
    expect(screen.getByRole("status")).toHaveTextContent("block unknown");
    expect(screen.getByText("Bookings").nextElementSibling).toHaveTextContent("unknown");
    expect(screen.getByText("Currently held").nextElementSibling).toHaveTextContent("unknown");
    expect(screen.getByText("Reviews after a shop cancellation: unknown")).toBeInTheDocument();
    expect(screen.queryByText("0 reviews")).not.toBeInTheDocument();
  });
  it("retries and replaces unknown figures after a successful read", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    renderView(); await screen.findByRole("alert");
    const calls = read.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await synced();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("refreshes a complete scan", async () => {
    renderView(); await synced();
    const calls = read.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 1));
  });
});
