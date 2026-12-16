import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShopStatistics } from "./ShopStatistics";
import { readShopStats } from "../lib/shopStats";

vi.mock("../lib/shopStats", async (original) => {
  const actual = await original<typeof import("../lib/shopStats")>();
  return { ...actual, readShopStats: vi.fn() };
});
const read = vi.mocked(readShopStats);
const renderView = () => render(<ShopStatistics headingRef={() => {}} />);

beforeEach(() => {
  read.mockResolvedValue({ syncedTo: 123n, reviews: 2, stars: [0, 0, 1, 0, 1],
    average: 4, reviewsAfterShopCancellation: 1, bookings: 4, customerCancellations: 1,
    shopCancellations: 1, held: 10_000_000n, refunded: 5_000_000n, settledToShop: 4_850_000n,
    platformFees: 150_000n, withdrawn: 4_850_000n, feesWithdrawn: 0n });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("shop statistics screen", () => {
  it("shows the synced block after a complete scan", async () => {
    renderView();
    expect(await screen.findByText("Synced to block 123")).toBeInTheDocument();
  });
  it("shows the average and review count", async () => {
    renderView();
    expect(await screen.findByText("4.0 ★")).toBeInTheDocument();
    expect(screen.getByText("2 reviews")).toBeInTheDocument();
  });
  it("shows the five star buckets including zeroes", async () => {
    renderView();
    await screen.findByText("Synced to block 123");
    expect(document.querySelectorAll(".star-row")).toHaveLength(5);
    expect(screen.getByText("1 stars")).toBeInTheDocument();
  });
  it("shows shop cancellations and post-cancellation reviews apart from the cancellation rate", async () => {
    renderView();
    expect(await screen.findByText("Cancelled by the shop: 1")).toBeInTheDocument();
    expect(screen.getByText("Reviews after a shop cancellation: 1")).toBeInTheDocument();
  });
  it("shows the cancellation denominator", async () => {
    renderView();
    expect(await screen.findByText("Cancellation rate: 25.0% (1/4)")).toBeInTheDocument();
  });
  it("separates held, refunded, settled and withdrawn totals", async () => {
    renderView();
    await screen.findByText("Synced to block 123");
    expect(screen.getAllByText(/sUSD/)).toHaveLength(6);
    expect(screen.getByText("Settled to the shop").nextElementSibling).toHaveTextContent("4.85 sUSD");
    expect(screen.getByText("Platform fees").nextElementSibling).toHaveTextContent("0.15 sUSD");
    expect(screen.getByText("Withdrawn by the shop").nextElementSibling).toHaveTextContent("4.85 sUSD");
  });
  it("does not invent an average with zero reviews", async () => {
    read.mockResolvedValueOnce({ syncedTo: 123n, reviews: 0, stars: [0, 0, 0, 0, 0],
      average: null, reviewsAfterShopCancellation: 0, bookings: 0, customerCancellations: 0,
      shopCancellations: 0, held: 0n, refunded: 0n, settledToShop: 0n, platformFees: 0n,
      withdrawn: 0n, feesWithdrawn: 0n });
    renderView();
    expect(await screen.findByText("0 reviews")).toBeInTheDocument();
    expect(screen.getByText("unknown ★")).toBeInTheDocument();
  });
  it("keeps figures unknown when the chain read fails", async () => {
    read.mockRejectedValueOnce(new Error("RPC unavailable"));
    renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent("RPC unavailable");
    expect(screen.getByText("Currently held").nextElementSibling).toHaveTextContent("unknown");
  });
  it("retries a failed read", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    renderView();
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Refresh chain data" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
});
