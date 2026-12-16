import { describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { fromSignFunction, SignatureMismatch, signAndVerify, type TypedData } from "@sdk/signer";
import { isOriginError, isPrivyExit } from "./privy";

const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
const typed = {
  domain: { name: "FairSlot", version: "1", chainId: 688689n },
  types: { Claim: [{ name: "amount", type: "uint256" }] },
  primaryType: "Claim",
  message: { amount: 12345678901234567890n },
} as TypedData;

describe("Privy adapter", () => {
  it("imports its runtime only on demand", async () => {
    const loaded = vi.fn();
    vi.doMock("./privy-runtime", () => {
      loaded();
      return { PrivyRuntime: () => null };
    });
    const { loadPrivy } = await import("./privy");
    expect(loaded).not.toHaveBeenCalled();
    await loadPrivy();
    expect(loaded).toHaveBeenCalledOnce();
    vi.doUnmock("./privy-runtime");
  });

  it("sends decimal strings and verifies against the original BigInts", async () => {
    const sign = vi.fn(async (normalized: Record<string, unknown>) => {
      const domain = normalized.domain as { chainId: string };
      const message = normalized.message as { amount: string };
      expect(domain.chainId).toBe("688689");
      expect(message.amount).toBe("12345678901234567890");
      expect(JSON.stringify(normalized)).not.toContain("BigInt");
      return account.signTypedData(typed);
    });
    const signer = fromSignFunction(account.address, sign);
    await expect(signAndVerify(signer, typed)).resolves.toMatch(/^0x/);
    expect(sign).toHaveBeenCalledOnce();
  });

  it("rejects a signature from a different wallet", async () => {
    const other = privateKeyToAccount(`0x${"22".repeat(32)}`);
    const signer = fromSignFunction(account.address, () => other.signTypedData(typed));
    await expect(signAndVerify(signer, typed)).rejects.toBeInstanceOf(SignatureMismatch);
  });

  it("recognizes an origin allowlist error", () => {
    expect(isOriginError(new Error("Origin is not allowed"))).toBe(true);
    expect(isOriginError(new Error("Network failed"))).toBe(false);
  });

  it("maps a 4001 rejection to a Privy exit", () => {
    expect(isPrivyExit({ code: 4001 })).toBe(true);
  });
});
