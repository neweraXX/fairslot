import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletChoice } from "./WalletChoice";
import type { DiscoveredWallet } from "../lib/wallet/eip6963";

afterEach(cleanup);

function wallet(name: string): DiscoveredWallet {
  return { info: { uuid: name, name, icon: "", rdns: `${name}.wallet` },
    provider: { request: vi.fn() } };
}

describe("wallet choice", () => {
  it("auto selects demo when there is no browser wallet and hides email by default", () => {
    render(<WalletChoice wallets={[]} onConnect={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Try instantly/ })).toHaveAttribute("data-state", "checked");
    expect(screen.queryByRole("radio", { name: /email/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/no wallet found/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("shows one browser wallet and waits for Continue to connect", async () => {
    const user = userEvent.setup();
    const connect = vi.fn().mockResolvedValue(undefined);
    render(<WalletChoice wallets={[wallet("MetaMask")]} onConnect={connect} onBack={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByText("Choose an option")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /MetaMask/ }));
    expect(connect).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser" }));
  });

  it("keeps browser wallets as separate options and permits changing selection", async () => {
    const user = userEvent.setup();
    const connect = vi.fn().mockResolvedValue(undefined);
    render(<WalletChoice wallets={[wallet("Alpha"), wallet("Beta")]} onConnect={connect} onBack={vi.fn()} />);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    await user.click(screen.getByRole("radio", { name: /Alpha/ }));
    await user.click(screen.getByRole("radio", { name: /Beta/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(connect.mock.calls[0]?.[0].wallet.info.name).toBe("Beta");
  });

  it("locks controls and ignores a second click while connecting", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const connect = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<WalletChoice wallets={[]} onConnect={connect} onBack={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to Try instantly");
    expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Try instantly/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Connecting…" }));
    expect(connect).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it.each([
    [4001, "You declined the connection. Try again or pick another option."],
    [4100, "Allow this site in your wallet, then press Continue."],
    [4902, "Could not connect. Try again."],
  ])("shows inline error for code %i and retains selection", async (code, message) => {
    const user = userEvent.setup();
    const connect = vi.fn().mockRejectedValueOnce(Object.assign(new Error("failed"), { code }))
      .mockResolvedValue(undefined);
    render(<WalletChoice wallets={[wallet("MetaMask")]} onConnect={connect} onBack={vi.fn()} />);
    await user.click(screen.getByRole("radio", { name: /MetaMask/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("radio", { name: /MetaMask/ })).toHaveAttribute("data-state", "checked");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("keeps email available after a recoverable login error", async () => {
    const user = userEvent.setup();
    const connect = vi.fn().mockRejectedValue(new Error("invalid_credentials"));
    render(<WalletChoice wallets={[]} emailAvailable onConnect={connect} onBack={vi.fn()} />);
    await user.click(screen.getByRole("radio", { name: /Continue with email/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not connect. Try again.");
    expect(screen.getByRole("radio", { name: /Continue with email/ })).toBeInTheDocument();
  });

  it("allows email only when explicitly available", () => {
    render(<WalletChoice wallets={[]} emailAvailable onConnect={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Continue with email/ })).toBeInTheDocument();
  });

  it.each([
    ["origin", "Email login is not enabled for this site yet."],
    ["load-error", "Email login could not load. Choose another option."],
  ] as const)("hides email after %s and keeps demo usable", async (state, message) => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<WalletChoice wallets={[]} emailState={state} onConnect={connect} onBack={vi.fn()} />);
    expect(screen.queryByRole("radio", { name: /Continue with email/ })).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(connect).toHaveBeenCalledWith({ kind: "demo" });
  });
});
