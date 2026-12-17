import { vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { TxEvidence } from "@sdk/evidence";
import type { Offer } from "@sdk/typed";
import type { BookingInput, FlowDependencies, FlowReceipt } from "./types";

export const ownerAccount = privateKeyToAccount(`0x${"11".repeat(32)}`);
export const key = privateKeyToAccount(`0x${"22".repeat(32)}`);
export const offer: Offer = {
  shop: "0x3333333333333333333333333333333333333333",
  resourceId: `0x${"44".repeat(32)}`,
  start: 1_900_000_800n, end: 1_900_002_600n,
  deposit: 5_000_000n, cancelBy: 1_900_000_200n,
  feeBps: 300, offerId: 7n, expiry: 1_900_000_100n,
};
export const bookingId = `0x${"55".repeat(32)}` as `0x${string}`;
export const hash = `0x${"66".repeat(32)}` as `0x${string}`;
export const bookedEvent = {
  name: "Booked",
  address: "0x7777777777777777777777777777777777777777" as `0x${string}`,
  args: { bookingId, owner: ownerAccount.address },
};
export const validEvidence = {
  validity: "VALID", status: 1, eventStatus: "MATCHED",
} as TxEvidence;

export function makeDependencies(overrides: Record<string, unknown> = {}) {
  const memory = new Map<string, string>();
  const rpc = {
    latestBlock: vi.fn(async () => ({ number: 100n, timestamp: 1_900_000_000n })),
    slotState: vi.fn(async () => 0n),
    tokenBalance: vi.fn(async () => 5_000_000n),
    allowance: vi.fn(async () => 5_000_000n),
    usedNonce: vi.fn(async () => false),
    tokenNonce: vi.fn(async () => 0n),
    claimNonce: vi.fn(async () => 0n),
    bookNonce: vi.fn(async () => 0n),
    sendClaim: vi.fn(async () => hash),
    prepareBook: vi.fn(async () => ({
      use: false, value: 0n, deadline: 0n, v: 0,
      r: `0x${"00".repeat(32)}` as `0x${string}`,
      s: `0x${"00".repeat(32)}` as `0x${string}`,
    })),
    sendBook: vi.fn(async () => hash),
    preflight: vi.fn(async () => undefined),
    receipt: vi.fn(async (): Promise<FlowReceipt | null> => ({
      status: "success", blockNumber: 101n, events: [bookedEvent],
    })),
    evidence: vi.fn(async () => validEvidence),
    readBooking: vi.fn(), sendCancel: vi.fn(), prepareCancel: vi.fn(),
    preflightCancel: vi.fn(), tokenBalanceAt: vi.fn(),
  };
  const deps = {
    rpc,
    relay: {
      challenge: vi.fn(async (address: string) => ({
        k: address, nonce: `0x${"88".repeat(32)}`,
        expiry: 1_900_000_100n, chainId: 688689,
      })),
      activate: vi.fn(async () => ({ status: "confirmed" })),
      activation: vi.fn(async () => ({ status: "confirmed" })),
    },
    clock: {
      nowSeconds: () => 1_900_000_000n,
      nowMilliseconds: () => 1_900_000_000_000,
    },
    storage: {
      get: (keyName: string) => memory.get(keyName) ?? null,
      set: (keyName: string, value: string) => memory.set(keyName, value),
      remove: (keyName: string) => memory.delete(keyName),
    },
    verifyOffer: vi.fn(async () => []),
    evidenceContext: vi.fn(async () => ({}) as never),
    accountAddress: () => ownerAccount.address,
    ...overrides,
  } as unknown as FlowDependencies;
  return { deps, rpc, memory };
}

export function makeInput(): BookingInput {
  return {
    offer, shopSignature: `0x${"99".repeat(65)}`,
    owner: {
      address: ownerAccount.address,
      signTypedData: (typed) => ownerAccount.signTypedData(typed as never),
    },
    sessionKey: key,
    sponsor: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  };
}
