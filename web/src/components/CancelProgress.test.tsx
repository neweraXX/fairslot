import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CancelProgress } from "./CancelProgress";
import type { FlowState } from "../lib/flows/types";

const hash = `0x${"a".repeat(64)}` as const;
const retry = vi.fn();
const check = vi.fn();
const view = (flow: FlowState) => render(<CancelProgress flow={flow} copied=""
  onCopy={() => undefined} onRetry={retry} onCheck={check} />);
afterEach(() => { cleanup(); retry.mockClear(); check.mockClear(); });

describe("cancellation progress recovery", () => {
  it("shows signing, sending and confirming steps with live status", () => {
    view({ step: "confirming", hash });
    expect(screen.getByRole("status")).toHaveTextContent("Confirm refund");
    expect(screen.getByText("Sign cancellation")).toBeInTheDocument();
    expect(screen.getByText("Send transaction")).toBeInTheDocument();
    expect(screen.getByText("Confirm refund", { exact: true })).toBeInTheDocument();
  });

  it("offers Sign again after a declined signature", () => {
    view({ step: "failed", reason: "UserRejected", message: "4001" });
    expect(screen.getByRole("status")).toHaveTextContent("You declined the signature.");
    fireEvent.click(screen.getByRole("button", { name: "Sign again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("checks an unknown hash without a resend action", () => {
    view({ step: "failed", reason: "UNKNOWN", hash });
    expect(screen.getByRole("button", { name: "Check status" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign again" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    expect(check).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
  });

  it("explains an account change", () => {
    view({ step: "failed", reason: "AccountChanged" });
    expect(screen.getByRole("status")).toHaveTextContent("Account changed; start again.");
    expect(screen.getByRole("button", { name: "Start again" })).toBeInTheDocument();
  });

  it("does not offer a resend after an account change with a broadcast hash", () => {
    view({ step: "failed", reason: "AccountChanged", hash });
    expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check status" })).toBeInTheDocument();
  });
});
