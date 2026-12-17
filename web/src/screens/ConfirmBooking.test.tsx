import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FlowState } from "../lib/flows/types";
import type { WalletConnection } from "../lib/wallet/types";
import type { Slot } from "../ui/format";
import { verifyRelayOffer } from "../lib/verifyOffer";
import { hashOffer } from "@sdk/typed";
import { keccak256, toBytes } from "viem";
import { config } from "../config";
import { ConfirmBooking } from "./ConfirmBooking";
import { bookingStepStatus } from "./BookingProgress";

vi.mock("../lib/verifyOffer", () => ({
  configuredResourceIds: () => [], verifyRelayOffer: vi.fn(),
}));
vi.mock("./BookingResult", () => ({ BookingResult: () => <div>Booking receipt</div> }));

const offer = {
  shop: "0x1111111111111111111111111111111111111111",
  resourceId: keccak256(toBytes(config.resources[0]!)),
  start: 1800000000n, end: 1800001800n, cancelBy: 1799998800n,
  deposit: 5000000n, feeBps: 300, offerId: 1n, expiry: 1799999400n,
} as Slot["offer"];
const slot: Slot = { id: "room-1", room: "Treatment room 1", start: Number(offer!.start),
  end: Number(offer!.end), cancelBy: Number(offer!.cancelBy),
  offerHash: hashOffer(offer!), offer, signature: `0x${"c".repeat(130)}` };
const wallet = { address: offer!.shop, kind: "demo", disconnect: vi.fn() } as unknown as WalletConnection;
const props = (flow: FlowState = { step: "idle" }) => ({
  headingRef: vi.fn(), slot, sessionKeyAddress: null, copied: "", onCopy: vi.fn(),
  wallet, wallets: [], connect: vi.fn(), flow, mock: true, onRun: vi.fn(),
  onCheck: vi.fn(), onDisconnect: vi.fn(), onStartAgain: vi.fn(), bookingRecord: null,
});

beforeEach(() => {
  vi.mocked(verifyRelayOffer).mockResolvedValue({ errors: [], staleHead: false } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("confirmation offer checks", () => {
  it("shows all four rows while checking and enables booking only after verification", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(verifyRelayOffer).mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
    render(<ConfirmBooking {...props()} />);
    for (const label of ["Shop signature is valid", "Offer details match the shop",
      "Offer has not expired", "Slot is still open"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Confirm booking" })).toBeDisabled();
    finish({ errors: [], staleHead: false });
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm booking" })).toBeEnabled());
  });

  it.each([
    ["SHOP_SIGNATURE_INVALID", "Shop signature is valid"],
    ["DEPOSIT_MISMATCH", "Offer details match the shop"],
    ["OFFER_EXPIRED", "Offer has not expired"],
    ["SLOT_NOT_AVAILABLE", "Slot is still open"],
  ])("marks %s failed and blocks booking", async (error, label) => {
    vi.mocked(verifyRelayOffer).mockResolvedValue({ errors: [error], staleHead: false } as never);
    render(<ConfirmBooking {...props()} />);
    await waitFor(() => expect(screen.getByText(label).closest("li")).toHaveClass("is-failed"));
    expect(screen.getByRole("button", { name: "Confirm booking" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pick another time" })).toBeEnabled();
  });
  it("blocks when the displayed Offer details differ from the signed Offer", async () => {
    render(<ConfirmBooking {...props()} slot={{ ...slot, cancelBy: slot.cancelBy + 60 }} />);
    await waitFor(() => expect(screen.getByText("Offer details match the shop").closest("li"))
      .toHaveClass("is-failed"));
    expect(screen.getByRole("button", { name: "Confirm booking" })).toBeDisabled();
  });
});

describe("confirmation progress and recovery", () => {
  it("keeps Confirm booking as the only primary action before wallet connection", () => {
    const values = props();
    render(<ConfirmBooking {...values} wallet={null} />);
    expect(document.querySelectorAll(".confirm-page .button-primary")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Confirm booking" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Continue" })).toHaveClass("button-secondary");
    expect(screen.getAllByRole("button", { name: "Back to available times" })).toHaveLength(1);
  });
  it.each([
    ["idle", "idle"], ["claim", "active"], ["permit", "done"],
    ["confirmed", "done"],
  ] as const)("maps claim at %s to %s", (step, expected) => {
    expect(bookingStepStatus({ step }, "claim")).toBe(expected);
  });
  it("shows skipped steps and the current stage in the status region", () => {
    render(<ConfirmBooking {...props({ step: "bookIntent", skipped: ["claim", "permit"] })} />);
    expect(screen.getByText("Get demo tokens").closest("li")).toHaveAttribute("data-step-state", "skipped");
    expect(screen.getByText("Authorize deposit").closest("li")).toHaveAttribute("data-step-state", "skipped");
    expect(screen.getByText("Confirm booking", { selector: "strong" }).closest("li"))
      .toHaveAttribute("data-step-state", "active");
    expect(document.querySelector(".confirm-live-status")).toHaveTextContent("Confirm booking: in progress");
  });
  it("maps active, done, skipped and failed states from FlowState", () => {
    expect(bookingStepStatus({ step: "permit", skipped: ["claim"] }, "claim")).toBe("skipped");
    expect(bookingStepStatus({ step: "permit" }, "permit")).toBe("active");
    expect(bookingStepStatus({ step: "sending" }, "bookIntent")).toBe("done");
    expect(bookingStepStatus({ step: "failed" }, "preflight", "preflight")).toBe("failed");
    expect(bookingStepStatus({ step: "idle" }, "confirmed")).toBe("idle");
  });
  it.each([
    ["UserRejected", "You declined the signature", "Sign again"],
    ["PreflightBlocked", "SenderAccountNotActivated", "Try again"],
    ["TIMEOUT", "Booking could not continue before sending", "Try again"],
    ["UNKNOWN", "Booking could not continue before sending", "Try again"],
    ["SlotTaken", "This slot was just taken", "Pick another time"],
    ["OfferExpired", "This offer expired", "Pick another time"],
    ["AccountChanged", "Your wallet changed. Start again.", "Start again"],
  ] as const)("handles %s with one recovery action", async (reason, message, action) => {
    const values = props({ step: "failed", reason, message: `PreflightBlocked:${message}` });
    render(<ConfirmBooking {...values} />);
    expect(screen.getByRole("group", { name: "Booking problem" })).toHaveTextContent(message);
    await userEvent.click(screen.getByRole("button", { name: action }));
    if (action === "Sign again" || action === "Try again") expect(values.onRun).toHaveBeenCalledOnce();
    if (action === "Start again") expect(values.onStartAgain).toHaveBeenCalledOnce();
  });
  it("counts down and automatically retries a busy setup service", async () => {
    vi.useFakeTimers();
    const values = props({ step: "failed", reason: "RelayBusy", message: "429 Retry-After: 2" });
    render(<ConfirmBooking {...values} />);
    expect(screen.getByRole("group", { name: "Booking problem" })).toHaveTextContent("retry in 2 s");
    await vi.advanceTimersByTimeAsync(2000);
    expect(values.onRun).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
  it("keeps the progress card sticky before the result and releases it once the result shows", () => {
    const { container, rerender } = render(<ConfirmBooking {...props({ step: "idle" })} />);
    expect(container.querySelector(".confirm-progress-card")).toHaveClass("is-sticky");
    rerender(<ConfirmBooking {...props({ step: "confirmed", bookingId: `0x${"b".repeat(64)}` } as FlowState)} />);
    expect(screen.getByText("Booking receipt")).toBeInTheDocument();
    expect(container.querySelector(".confirm-progress-card")).not.toHaveClass("is-sticky");
  });
  it("tells an email wallet user what one click signs, not that the wallet will show a hash", () => {
    const email = { ...wallet, kind: "privy" } as unknown as WalletConnection;
    render(<ConfirmBooking {...props({ step: "idle" })} wallet={email} />);
    expect(screen.getByText(/Confirm signs with your email wallet/)).toHaveTextContent("exactly 5 sUSD");
    expect(screen.queryByText(/Your wallet will show an offerHash/)).not.toBeInTheDocument();
  });
  it("hides Back after a transaction hash exists", () => {
    render(<ConfirmBooking {...props({ step: "confirming", hash: `0x${"a".repeat(64)}` })} />);
    expect(screen.queryByRole("button", { name: "Back to available times" })).not.toBeInTheDocument();
    expect(document.querySelector(".confirm-live-status")).toHaveTextContent("waiting for receipt");
  });
  it("marks a taken slot failed in the Offer checklist without a duplicate recovery button", async () => {
    render(<ConfirmBooking {...props({ step: "failed", reason: "SlotTaken" })} />);
    await waitFor(() => expect(screen.getByText("Slot is still open").closest("li"))
      .toHaveClass("is-failed"));
    expect(screen.getAllByRole("button", { name: "Pick another time" })).toHaveLength(1);
  });
});

describe("UI-M3 booking states", () => {
  const hash = `0x${"a".repeat(64)}` as `0x${string}`;
  const bookingId = `0x${"b".repeat(64)}` as `0x${string}`;
  const evidence = { hash, status: 1, validity: "VALID", eventStatus: "MATCHED",
    blockNumber: "42", events: [{ name: "Booked", args: { bookingId, owner: wallet.address,
      start: slot.start, end: slot.end } }] } as unknown as FlowState["evidence"];

  it.each([
    [{ step: "idle" }, "Ready to confirm booking", null],
    [{ step: "verifyingOffer" }, "Checking offer: in progress", "Checking offer"],
    [{ step: "ensuringSessionKey" }, "Preparing your session: in progress", "Preparing your session"],
    [{ step: "bookIntent" }, "Confirm booking: in progress", "Confirm booking"],
    [{ step: "preflight" }, "Checking before sending: in progress", "Checking before sending"],
    [{ step: "sending" }, "Sending transaction", "Sending"],
    [{ step: "confirming", hash }, "Sent — waiting for receipt", "Confirmed"],
  ] as const)("renders %s", async (flow, message, activeLabel) => {
    render(<ConfirmBooking {...props(flow as FlowState)} />);
    if (flow.step === "idle") await waitFor(() => expect(screen.getByRole("button", { name: "Confirm booking" }))
      .toBeEnabled());
    expect(document.querySelector(".confirm-live-status")).toHaveTextContent(message);
    if (activeLabel) expect(screen.getByText(activeLabel, { selector: "strong" }).closest("li"))
      .toHaveAttribute("data-step-state", "active");
    if (flow.step !== "idle") expect(screen.queryByText(/Your wallet will show an offerHash/))
      .not.toBeInTheDocument();
    if ("hash" in flow) {
      expect(screen.getByRole("link", { name: "View on Pharosscan" })).toHaveAttribute("href",
        `${config.explorerUrl}/tx/${hash}`);
      expect(screen.getByText("Checked before sending", { selector: ".confirm-check-history h2" }))
        .toBeInTheDocument();
      expect(screen.queryByText(/Your wallet will show an offerHash/)).not.toBeInTheDocument();
    }
  });

  it("places a verified result first, focuses it, and folds history", async () => {
    const flow: FlowState = { step: "confirmed", hash, bookingId, evidence };
    const { container } = render(<ConfirmBooking {...props(flow)} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Booking confirmed");
    expect(screen.queryByRole("button", { name: "Confirm booking" })).not.toBeInTheDocument();
    expect(screen.getByText("Confirmed in block 42")).toBeInTheDocument();
    expect(screen.getByText("Confirmed", { selector: "strong" }).closest("li"))
      .toHaveAttribute("data-step-state", "done");
    expect(container.querySelector(".confirm-result")!.compareDocumentPosition(
      container.querySelector(".confirm-history")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector(".confirm-result")));
    expect(screen.getByText("How it was confirmed").closest("details")).not.toHaveAttribute("open");
  });

  it("keeps result and final step unknown when the connected owner differs", () => {
    const other: WalletConnection = { ...wallet,
      address: "0x2222222222222222222222222222222222222222" };
    render(<ConfirmBooking {...props({ step: "confirmed", hash, bookingId, evidence })} wallet={other} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Confirmation unknown");
    expect(screen.getByText("Confirmed", { selector: "strong" }).closest("li"))
      .toHaveAttribute("data-step-state", "unknown");
  });

  it("offers retry before sending and status checking after a hash", async () => {
    const before = props({ step: "failed", reason: "UNKNOWN" });
    const { rerender } = render(<ConfirmBooking {...before} />);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(before.onRun).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Check status" })).not.toBeInTheDocument();
    const after = props({ step: "failed", reason: "UNKNOWN", hash });
    rerender(<ConfirmBooking {...after} />);
    await userEvent.click(screen.getByRole("button", { name: "Check status" }));
    expect(after.onCheck).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "View on Pharosscan" })).toHaveAttribute("href",
      `${config.explorerUrl}/tx/${hash}`);
  });
});
