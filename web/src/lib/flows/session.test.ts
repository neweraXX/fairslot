import { describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { ensureSessionKey } from "./session";
import type { FlowDependencies } from "./types";

const key = privateKeyToAccount(`0x${"22".repeat(32)}`);
const noWait = { intervalMs: 1_500, timeoutMs: 6_000, sleep: async () => undefined };

function deps(activate: { status: string }, polls: string[]) {
  const activation = vi.fn(async () => ({ status: polls.shift() ?? "pending" }));
  const relay = {
    challenge: vi.fn(async () => ({ k: key.address, nonce: `0x${"aa".repeat(32)}`, expiry: "9999999999" })),
    activate: vi.fn(async () => activate),
    activation,
  };
  return { value: { relay } as unknown as FlowDependencies, activation };
}

describe("ensureSessionKey", () => {
  it("returns at once when the key is already active", async () => {
    const { value, activation } = deps({ status: "already_active" }, []);
    await ensureSessionKey(value, key, noWait);
    expect(activation).not.toHaveBeenCalled();
  });

  it("keeps polling while the activation is pending, then succeeds (the first-click bug)", async () => {
    const { value, activation } = deps({ status: "pending" }, ["pending", "pending", "confirmed"]);
    await ensureSessionKey(value, key, noWait);
    expect(activation).toHaveBeenCalledTimes(3);
  });

  it("gives up with ActivationPending only after the whole wait", async () => {
    const { value, activation } = deps({ status: "pending" }, []);
    await expect(ensureSessionKey(value, key, noWait)).rejects.toThrow("ActivationPending");
    expect(activation).toHaveBeenCalledTimes(4);
  });
});
