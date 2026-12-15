import { describe, expect, it } from "vitest";
import { connectBrowserWallet } from "./browser";
import type { DiscoveredWallet } from "./eip6963";
import { config } from "../../config";

const account = "0x1111111111111111111111111111111111111111" as const;
function wallet(
  handler: (method: string, params?: unknown[]) => Promise<unknown>,
): DiscoveredWallet {
  return {
    info: { uuid: "test", name: "Test wallet", icon: "", rdns: "test.wallet" },
    provider: {
      request: ({ method, params }) => handler(method, params),
      on() {},
      removeListener() {},
    },
  };
}
describe("browser wallet adapter", () => {
  it("requests accounts, switches to Atlantic, and returns signer", async () => {
    const calls: string[] = [];
    const w = wallet(async (method) => {
      calls.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      return null;
    });
    const result = await connectBrowserWallet(w);
    expect(result.address).toBe(account);
    expect(calls).toContain("wallet_switchEthereumChain");
  });
  it("adds Atlantic after error 4902 and retries switch", async () => {
    const calls: string[] = [];
    let switches = 0;
    const w = wallet(async (method) => {
      calls.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      if (method === "wallet_switchEthereumChain" && switches++ === 0)
        throw Object.assign(new Error("missing chain"), { code: 4902 });
      return null;
    });
    await connectBrowserWallet(w);
    expect(calls).toContain("wallet_addEthereumChain");
    expect(switches).toBe(2);
  });
  it("requests permissions once after switch error 4100 and retries switch", async () => {
    const calls: string[] = [];
    let switches = 0;
    const w = wallet(async (method) => {
      calls.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      if (method === "wallet_switchEthereumChain" && switches++ === 0)
        throw Object.assign(new Error("unauthorized"), { code: 4100 });
      return null;
    });
    await connectBrowserWallet(w);
    expect(calls.filter((x) => x === "wallet_requestPermissions")).toHaveLength(
      1,
    );
    expect(switches).toBe(2);
  });
  it("propagates a declined chain prompt as 4001", async () => {
    const w = wallet(async (method) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "wallet_switchEthereumChain")
        throw Object.assign(new Error("declined"), { code: 4001 });
      return null;
    });
    await expect(connectBrowserWallet(w)).rejects.toMatchObject({ code: 4001 });
  });
  it("asks for permissions and retries typed signing once after 4100", async () => {
    let signs = 0,
      permissions = 0,
      reads = 0;
    const w = wallet(async (method) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") {
        reads++;
        return [account];
      }
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      if (method === "eth_signTypedData_v4") {
        signs++;
        if (signs === 1)
          throw Object.assign(new Error("unauthorized"), { code: 4100 });
        return "0x1234";
      }
      if (method === "wallet_requestPermissions") {
        permissions++;
        return null;
      }
      return null;
    });
    const c = await connectBrowserWallet(w);
    const signature = await c.signer.signTypedData({
      domain: { name: "x" },
      types: { Thing: [{ name: "n", type: "uint256" }] },
      primaryType: "Thing",
      message: { n: 1n },
    } as never);
    expect(signature).toBe("0x1234");
    expect(signs).toBe(2);
    expect(permissions).toBe(1);
    expect(reads).toBeGreaterThanOrEqual(3);
  });
  it("does not retry a rejected typed signature", async () => {
    let signs = 0;
    const w = wallet(async (method) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      if (method === "eth_signTypedData_v4") {
        signs++;
        throw Object.assign(new Error("declined"), { code: 4001 });
      }
      return null;
    });
    const c = await connectBrowserWallet(w);
    await expect(
      c.signer.signTypedData({
        domain: { name: "x" },
        types: { Thing: [{ name: "n", type: "uint256" }] },
        primaryType: "Thing",
        message: { n: 1n },
      } as never),
    ).rejects.toMatchObject({ name: "UserRejected" });
    expect(signs).toBe(1);
  });
  it("invalidates a pending wallet session when account changes", async () => {
    let listener: (...args: unknown[]) => void = () => {};
    const w = wallet(async (method) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [account];
      if (method === "eth_chainId") return `0x${config.chainId.toString(16)}`;
      return null;
    });
    w.provider.on = (event, fn) => {
      if (event === "accountsChanged") listener = fn;
    };
    let invalidated = 0;
    const c = await connectBrowserWallet(w, () => invalidated++);
    listener(["0x2222222222222222222222222222222222222222"]);
    expect(invalidated).toBe(1);
    c.disconnect();
  });
  it("invalidates a pending wallet session when chain changes", async () => {
    let listener: (...args: unknown[]) => void = () => {};
    const w = wallet(async (method) =>
      method === "eth_requestAccounts" || method === "eth_accounts"
        ? [account]
        : method === "eth_chainId"
          ? `0x${config.chainId.toString(16)}`
          : null,
    );
    w.provider.on = (event, fn) => {
      if (event === "chainChanged") listener = fn;
    };
    let invalidated = 0;
    await connectBrowserWallet(w, () => invalidated++);
    listener(["0x1"]);
    expect(invalidated).toBe(1);
  });
  it("removes provider listeners on disconnect", async () => {
    let removed = 0;
    const w = wallet(async (method) =>
      method === "eth_requestAccounts" || method === "eth_accounts"
        ? [account]
        : method === "eth_chainId"
          ? `0x${config.chainId.toString(16)}`
          : null,
    );
    w.provider.removeListener = () => {
      removed++;
    };
    const c = await connectBrowserWallet(w);
    c.disconnect();
    expect(removed).toBe(2);
  });
});
