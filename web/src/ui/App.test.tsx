import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { fakeChain } from "../mock/fakeChain";
import { fakeRelay } from "../mock/fakeRelay";
vi.mock("../lib/wallet/privy", () => ({
  loadPrivy: async () => ({ PrivyRuntime: ({ children }: { children: React.ReactNode }) => children }),
  isOriginError: () => false,
  isPrivyNetworkError: () => false,
}));
afterEach(() => {
  cleanup();
  fakeChain.reset();
  fakeRelay.reset();
  location.hash = "#/";
});
describe("accessible W1 screens", () => {
  it("shows the booking promise", () => {
    render(<App />);
    expect(
      screen.getByText(/Reserve with a 5 sUSD deposit/),
    ).toBeInTheDocument();
  });
  it("provides a fixed transaction status region", () => {
    render(<App />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
  it("focuses the heading after route navigation", async () => {
    location.hash = "#/";
    render(<App />);
    location.hash = "#/judge";
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Evidence" }),
      ).toHaveFocus(),
    );
  });
  it("does not show Booking confirmed without receipt evidence", () => {
    location.hash = "#/";
    render(<App />);
    expect(
      screen.queryByRole("heading", { name: "Booking confirmed" }),
    ).not.toBeInTheDocument();
  });
  it("shows dev fixture warning on the state page", () => {
    location.hash = "#/__states/4001";
    render(<App />);
    expect(screen.getByText(/Development fixtures only/)).toBeInTheDocument();
  });
  it("returns focus to the opener when the wallet dialog closes", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click((await screen.findAllByRole("button", { name: /, Treatment room 1/ }))[0]!);
    const opener = screen.getByRole("button", { name: "Reserve" });
    opener.focus();
    await user.click(opener);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });
  it("completes the real booking flow against the in-memory chain", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click((await screen.findAllByRole("button", { name: /, Treatment room 1/ }))[0]!);
    const reserve = screen.getByRole("button", { name: "Reserve" });
    await user.click(reserve);
    await user.click(screen.getByRole("radio", { name: /Try instantly/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirm booking" }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("heading", {
          name: "Booking confirmed", level: 1,
        }),
      ).toHaveLength(1),
    );
    expect(screen.getAllByRole("status").some((node) =>
      node.textContent?.includes("Mock chain booking confirmed"))).toBe(true);
  });
  it("keeps the selected offer and its signed hash after choosing a wallet", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click((await screen.findAllByRole("button", { name: /, Treatment room 1/ }))[0]!);
    const reserve = screen.getByRole("button", { name: "Reserve" });
    await user.click(reserve);
    await user.click(screen.getByRole("radio", { name: /Try instantly/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/offerHash/)).toBeInTheDocument();
    expect(screen.queryByText("Illustrative offer")).not.toBeInTheDocument();
  });
  it("does not expose simulated success or unfinished W2 labels", () => {
    render(<App />);
    expect(document.body).not.toHaveTextContent(/Simulated|W2/);
  });
});
