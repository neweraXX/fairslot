import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { privateKeyToAccount } from "viem/accounts";
import type { TypedData } from "@sdk/signer";
import type { PrivyBridge } from "./privy";
import { PrivyRuntime } from "./privy-runtime";

const sdk = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(async () => {}),
  sign: vi.fn(),
  callbacks: null as null | { onComplete?: () => void; onError?: (code: string) => void },
}));
const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
const typed = {
  domain: { name: "FairSlot", version: "1", chainId: 688689n },
  types: { Claim: [{ name: "amount", type: "uint256" }] },
  primaryType: "Claim",
  message: { amount: 12345678901234567890n },
} as TypedData;

vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: React.ReactNode }) => children,
  usePrivy: () => ({ ready: true, authenticated: true, error: null, logout: sdk.logout }),
  useWallets: () => ({ ready: true, wallets: [{
    type: "ethereum", walletClientType: "privy", address: account.address,
  }] }),
  useSignTypedData: () => ({ signTypedData: sdk.sign }),
  useLogin: (callbacks: typeof sdk.callbacks) => { sdk.callbacks = callbacks; return { login: sdk.login }; },
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Privy runtime bridge", () => {
  it("logs in with email, verifies signatures, and logs out", async () => {
    sdk.sign.mockImplementation(async (value: unknown) => {
      const normalized = value as { domain: { chainId: string }; message: { amount: string } };
      expect(normalized.domain.chainId).toBe("688689");
      expect(normalized.message.amount).toBe("12345678901234567890");
      return { signature: await account.signTypedData(typed) };
    });
    let bridge: PrivyBridge | null = null;
    render(<PrivyRuntime onReady={(value) => { bridge = value; }} onError={vi.fn()}>
      <span>ready</span>
    </PrivyRuntime>);
    await waitFor(() => expect(bridge).not.toBeNull());
    const connected = bridge!.login();
    expect(sdk.login).toHaveBeenCalledWith({ loginMethods: ["email"] });
    sdk.callbacks?.onComplete?.();
    const wallet = await connected;
    expect(wallet.kind).toBe("privy");
    expect(wallet.address).toBe(account.address);
    await expect(wallet.signer.signTypedData(typed)).resolves.toMatch(/^0x/);
    expect(sdk.sign).toHaveBeenCalledWith(expect.any(Object), {
      address: account.address, uiOptions: { showWalletUIs: false },
    });
    wallet.disconnect();
    await waitFor(() => expect(sdk.logout).toHaveBeenCalledOnce());
  });

  it("rejects a signature belonging to another address", async () => {
    const other = privateKeyToAccount(`0x${"22".repeat(32)}`);
    sdk.sign.mockResolvedValue({ signature: await other.signTypedData(typed) });
    let bridge: PrivyBridge | null = null;
    render(<PrivyRuntime onReady={(value) => { bridge = value; }} onError={vi.fn()}>
      <span>ready</span>
    </PrivyRuntime>);
    await waitFor(() => expect(bridge).not.toBeNull());
    const connected = bridge!.login();
    sdk.callbacks?.onComplete?.();
    const wallet = await connected;
    await expect(wallet.signer.signTypedData(typed)).rejects.toMatchObject({ name: "SignatureMismatch" });
  });
});
