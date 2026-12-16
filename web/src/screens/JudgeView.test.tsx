import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import manifest from "../../public/attempts.json" with { type: "json" };
import { JudgeView, deployedCommit } from "./JudgeView";
import { loadAttempts, replayAttempt, replayBoundary } from "../lib/attempts";
import type { MeasurementSummary } from "../lib/attempts";
import { percentOver, reservationRatio } from "./JudgeSections";

vi.mock("../lib/attempts", () => ({ loadAttempts: vi.fn(), replayAttempt: vi.fn(), replayBoundary: vi.fn() }));
const load = vi.mocked(loadAttempts);
const replay = vi.mocked(replayAttempt);
const replayControl = vi.mocked(replayBoundary);
const renderView = () => render(<JudgeView headingRef={() => {}} copied="" onCopy={() => {}} />);

beforeEach(() => {
  load.mockResolvedValue(manifest as never);
  replay.mockImplementation(async (attempt) => ({
    validity: "VALID", classifier: "SUCCESS", status: "0x1", feeWei: "343409000000000",
    ownerBefore: "0", ownerAfter: "0",
    tokenBefore: attempt.action === "cancel" ? "45000000" : "50000000",
    tokenAfter: attempt.action === "cancel" ? "50000000" : "45000000",
    reason: "Receipt, block, event and balances match.",
    syncedBlock: 34753366,
  }));
  replayControl.mockResolvedValue({
    validity: "VALID", classifier: "UNKNOWN", status: "0x1", feeWei: "34266000000000",
    ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null,
    reason: "Transaction, receipt and canonical block match.", syncedBlock: 34293985,
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Judge view", () => {
  it("calculates the headline from the warm measurement", async () => {
    renderView();
    const warm = manifest.measurements.find((row) => row.scenario === "warm")!;
    const percent = percentOver(warm as MeasurementSummary).replace(".", "\\.");
    expect(await screen.findByText(new RegExp(`The system paid ${percent}`)))
      .toBeInTheDocument();
    expect(screen.getByText(/The customer paid 0 PROS/)).toBeInTheDocument();
  });
  it("changes the displayed cost when the measurement changes", async () => {
    const altered = structuredClone(manifest);
    altered.measurements[1]!.systemFeeMedianWei = altered.measurements[1]!.selfPaySystemFeeMedianWei;
    load.mockResolvedValue(altered as never);
    renderView();
    expect(await screen.findByText(/The system paid 0% more/)).toBeInTheDocument();
  });
  it("shows exactly three metric cards and both scenarios", async () => {
    renderView();
    await screen.findByLabelText("Evidence metrics");
    expect(document.querySelectorAll(".metric-card")).toHaveLength(3);
    expect(screen.getByText("+21%")).toBeInTheDocument();
    expect(screen.getByText("+11.5%")).toBeInTheDocument();
    expect(screen.getByText(reservationRatio(manifest.measurements[1]! as MeasurementSummary))).toBeInTheDocument();
  });
  it("explains O, K and the sponsor in three steps", () => {
    renderView();
    expect(document.querySelectorAll(".three-steps li")).toHaveLength(3);
  });
  it("opens the 16 Dec web book and cancel pair", async () => {
    renderView();
    const pair = await screen.findByRole("region", { name: /Book → cancel/ });
    expect(within(pair).getByText("Book")).toBeInTheDocument();
    expect(within(pair).getByText("Cancel")).toBeInTheDocument();
    expect(within(pair).getAllByText("0 → 0")).toHaveLength(2);
    expect(within(pair).queryByText(/sUSD before/)).not.toBeInTheDocument();
    expect(within(pair).getAllByText(/not checked/)).toHaveLength(2);
  });
  it("links both live hashes to Pharosscan and keeps smoke attempts", async () => {
    renderView();
    const pair = await screen.findByRole("region", { name: /Book → cancel/ });
    for (const attempt of manifest.liveAttempts) {
      expect(within(pair).getByTitle(attempt.hash)).toBeInTheDocument();
    }
    expect(screen.getByTitle(manifest.attempts[0]!.hash)).toBeInTheDocument();
  });
  it("replays live and old transactions, then shows VALID with block", async () => {
    renderView();
    await userEvent.click(await screen.findByRole("button", { name: "Re-read from chain" }));
    await waitFor(() => expect(replay).toHaveBeenCalledTimes(
      manifest.liveAttempts.length + manifest.attempts.length));
    expect(replayControl).toHaveBeenCalledTimes(manifest.boundary.length);
    expect(replay.mock.calls[0]![0].id).toBe("e2e-web-book");
    const pair = screen.getByRole("region", { name: /Book → cancel/ });
    expect(within(pair).getAllByText("VALID")).toHaveLength(2);
    expect(within(pair).getAllByText(/synced to block/)).toHaveLength(2);
    expect(within(pair).getByText("50 → 45")).toBeInTheDocument();
    expect(within(pair).getByText("45 → 50")).toBeInTheDocument();
  });
  it("shows each broadcast boundary and the unbroadcast preflight", async () => {
    renderView();
    const boundary = await screen.findByRole("region", { name: "Boundary checks" });
    for (const row of manifest.boundary) {
      expect(within(boundary).getByTitle(row.hash)).toBeInTheDocument();
      expect(within(boundary).getAllByText(row.decision, { exact: true }).length).toBeGreaterThan(0);
    }
    expect(within(boundary).getByText(manifest.unbroadcast[0]!.input)).toBeInTheDocument();
    expect(within(boundary).getByText(manifest.unbroadcast[0]!.block)).toBeInTheDocument();
    expect(within(boundary).getByText(manifest.unbroadcast[0]!.decision)).toBeInTheDocument();
    expect(within(boundary).getByText("not broadcast")).toBeInTheDocument();
  });
  it("filters attempts by classifier after re-read", async () => {
    renderView();
    await userEvent.click(await screen.findByRole("button", { name: "Re-read from chain" }));
    const list = screen.getByRole("region", { name: "Recorded attempts" });
    await userEvent.click(within(list).getByRole("button", { name: "SUCCESS" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(manifest.attempts.length);
    expect(within(list).getByRole("button", { name: "SUCCESS" })).toHaveAttribute("aria-pressed", "true");
  });
  it("offers a copyable Docker command and source", () => {
    renderView();
    expect(screen.getByTitle(/docker run --rm/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy docker command" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Submission proof" })).toHaveAttribute(
      "href", expect.stringContaining("SUBMISSION_PROOF.md"));
  });
  it("describes the diagram", () => {
    renderView();
    expect(screen.getByRole("img", { name: "Sponsored booking flow" })).toBeInTheDocument();
  });
  it("shortens the deployed commit or falls back to dev", () => {
    expect(deployedCommit("abcdef123456")).toBe("abcdef1");
    expect(deployedCommit(undefined)).toBe("dev");
    renderView();
    expect(screen.getByText(/Deployed commit/)).toBeInTheDocument();
  });
});
