import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import manifest from "../../public/attempts.json" with { type: "json" };
import { JudgeView } from "./JudgeView";
import { loadAttempts, replayAttempt, replayBoundary } from "../lib/attempts";

vi.mock("../lib/attempts", () => ({ loadAttempts: vi.fn(), replayAttempt: vi.fn(), replayBoundary: vi.fn() }));
const load = vi.mocked(loadAttempts);
const replay = vi.mocked(replayAttempt);
const replayControl = vi.mocked(replayBoundary);
const renderView = () => render(<JudgeView headingRef={() => {}} copied="" onCopy={() => {}} />);

beforeEach(() => {
  load.mockResolvedValue(manifest as never);
  replay.mockResolvedValue({
    validity: "VALID", classifier: "SUCCESS", status: "0x1", feeWei: "343409000000000",
    ownerBefore: "0", ownerAfter: "0", tokenBefore: "50000000",
    tokenAfter: "45000000", reason: "Receipt, block, event and balances match.",
  });
  replayControl.mockResolvedValue({
    validity: "VALID", classifier: "UNKNOWN", status: "0x1", feeWei: "34266000000000",
    ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null,
    reason: "Transaction, receipt and canonical block match.",
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Judge view", () => {
  it("renders the cost headline without a wallet", () => {
    renderView();
    expect(screen.getByText(/system cost \+21%/)).toBeInTheDocument();
  });
  it("explains O, K and the sponsor in three steps", () => {
    renderView();
    expect(document.querySelectorAll(".three-steps li")).toHaveLength(3);
  });
  it("opens the recorded book and cancel pair", async () => {
    renderView();
    expect(await screen.findByText("Book: 5 sUSD held")).toBeInTheDocument();
    expect(screen.getByText("Cancel: 5 sUSD refunded")).toBeInTheDocument();
  });
  it("labels recorded data before a chain read", async () => {
    renderView();
    const rows = manifest.attempts.length + manifest.boundary.length + 2;
    expect(await screen.findAllByText("not re-read")).toHaveLength(rows);
  });
  it("shows both real receipt hashes", async () => {
    renderView();
    await screen.findByText("Book: 5 sUSD held");
    for (const item of manifest.attempts.filter((row) => ["book", "cancel"].includes(row.action))) {
      expect(screen.getByText(item.hash)).toBeInTheDocument();
    }
  });
  it("re-reads each published transaction", async () => {
    renderView();
    await userEvent.click(await screen.findByRole("button", { name: "Re-read from chain" }));
    await waitFor(() => expect(replay).toHaveBeenCalledTimes(manifest.attempts.length));
    expect(replayControl).toHaveBeenCalledTimes(manifest.boundary.length);
  });
  it("shows a current VALID result after a re-read", async () => {
    renderView();
    await userEvent.click(await screen.findByRole("button", { name: "Re-read from chain" }));
    const rows = manifest.attempts.length + manifest.boundary.length + 2;
    expect(await screen.findAllByText("VALID")).toHaveLength(rows);
  });
  it("keeps the evidence command and source available", () => {
    renderView();
    expect(screen.getByText(/docker run --rm/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Measurement source/ })).toHaveAttribute("href");
  });
  it("provides an accessible text description of the diagram", () => {
    renderView();
    expect(screen.getByRole("img", { name: /How a sponsored booking/ })).toBeInTheDocument();
  });
  it("states how many unbroadcast preflight attempts are recorded", async () => {
    renderView();
    expect(await screen.findByText(/Unbroadcast preflight attempts: 1 recorded/)).toBeInTheDocument();
  });
});
