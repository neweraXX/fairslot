import { afterEach, describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";
import type { Offer } from "@sdk/typed";
import { config } from "../config";
import { getOffers } from "../lib/relay";
import { runBooking, resumeBooking } from "../lib/flows/booking";
import { createLiveFlowDependencies } from "../lib/flows/live";
import type { BookingInput, FlowState } from "../lib/flows/types";
import { fakeChain } from "./fakeChain";
import { fakeRelay } from "./fakeRelay";

const owner = privateKeyToAccount(`0x${"31".repeat(32)}`);
const sessionKey = privateKeyToAccount(`0x${"32".repeat(32)}`);
const other = privateKeyToAccount(`0x${"34".repeat(32)}`);
const memory = new Map<string, string>();
const storage = {
  get: (key: string) => memory.get(key) ?? null,
  set: (key: string, value: string) => { memory.set(key, value); },
  remove: (key: string) => { memory.delete(key); },
};

async function fixture(onSign?: (name: string) => void) {
  const manifest = await getOffers();
  const row = manifest.offers[0];
  if (!row) throw new Error("MockOfferUnavailable");
  const offer: Offer = {
    ...row.offer,
    start: BigInt(row.offer.start), end: BigInt(row.offer.end),
    deposit: BigInt(row.offer.deposit), cancelBy: BigInt(row.offer.cancelBy),
    offerId: BigInt(row.offer.offerId), expiry: BigInt(row.offer.expiry),
  };
  const input: BookingInput = {
    offer, shopSignature: row.shopSignature,
    owner: {
      address: owner.address,
      signTypedData: (typed) => {
        onSign?.((typed as { primaryType: string }).primaryType);
        return owner.signTypedData(typed as never);
      },
    },
    sessionKey,
    sponsor: config.customerSponsor,
  };
  let current: Address = owner.address;
  const deps = createLiveFlowDependencies(() => ({
    ...input.owner, address: current,
  }));
  deps.storage = storage;
  return { input, deps, change: () => { current = other.address; } };
}

function fund(allowance = true) {
  fakeChain.tokens.set(owner.address.toLowerCase(), 10_000_000n);
  if (allowance) {
    fakeChain.allowances.set(
      `${owner.address.toLowerCase()}:${config.book.toLowerCase()}`,
      10_000_000n,
    );
  }
}

afterEach(() => {
  fakeChain.reset();
  fakeRelay.reset();
  memory.clear();
});

describe("F3a booking flow", () => {
  it("shows each signing stage immediately before the corresponding wallet request", async () => {
    const order: string[] = [];
    const { input, deps } = await fixture((name) => order.push(`sign:${name}`));
    fund(false);
    const result = await runBooking(deps, input, (state) => order.push(`step:${state.step}`));

    expect(result.step).toBe("confirmed");
    const permitStep = order.indexOf("step:permit");
    const permitSign = order.indexOf("sign:Permit");
    const bookStep = order.indexOf("step:bookIntent");
    const bookSign = order.indexOf("sign:BookIntent");
    expect(permitStep).toBeGreaterThan(-1);
    expect(permitSign).toBe(permitStep + 1);
    expect(bookStep).toBe(permitSign + 1);
    expect(bookSign).toBe(bookStep + 1);
  });

  it("marks claim and permit skipped when balances cover the deposit", async () => {
    const { input, deps } = await fixture();
    fund();
    const states: FlowState[] = [];
    const result = await runBooking(deps, input, (state) => states.push(state));

    expect(result.step).toBe("confirmed");
    expect(states.find((state) => state.skipped)?.skipped).toEqual(["claim", "permit"]);
    expect(states.every((state) => state.step !== "claim" && state.step !== "permit")).toBe(true);
    expect(states.at(-1)?.skipped).toEqual(["claim", "permit"]);
  });

  it("keeps both steps active when claim and permit are required", async () => {
    const { input, deps } = await fixture();
    const states: FlowState[] = [];
    const result = await runBooking(deps, input, (state) => states.push(state));

    expect(result.step).toBe("confirmed");
    expect(states.find((state) => state.skipped)?.skipped).toEqual([]);
    expect(states.map((state) => state.step)).toContain("claim");
    expect(states.map((state) => state.step)).toContain("permit");
  });

  it("stops after a wallet change during signing and leaves no pending payload", async () => {
    let changeWallet: () => void = () => undefined;
    const { input, deps, change } = await fixture((name) => {
      if (name === "BookIntent") changeWallet();
    });
    changeWallet = change;
    fund(false);
    const result = await runBooking(deps, input, () => undefined);

    expect(result.reason).toBe("AccountChanged");
    expect(memory.size).toBe(0);
    expect(fakeChain.transactions.size).toBe(0);
  });

  it("continues checking the original owner after broadcast if the wallet changes", async () => {
    const { input, deps, change } = await fixture();
    fund();
    const send = deps.rpc.sendBook.bind(deps.rpc);
    deps.rpc.sendBook = async (booking, permit) => {
      const hash = await send(booking, permit);
      change();
      return hash;
    };
    const result = await runBooking(deps, input, () => undefined);

    expect(result.step).toBe("confirmed");
    expect(result.evidence?.eventStatus).toBe("MATCHED");
    expect(fakeChain.transactions.size).toBe(1);
  });

  it("recovers a receipt that arrives after reload without another send", async () => {
    const { input, deps } = await fixture();
    fund();
    fakeChain.faults.timeoutReceipt = true;
    expect((await runBooking(deps, input, () => undefined)).reason).toBe("TIMEOUT");
    fakeChain.faults.timeoutReceipt = false;
    const count = fakeChain.transactions.size;
    const result = await resumeBooking(deps, input, () => undefined);

    expect(result.step).toBe("confirmed");
    expect(fakeChain.transactions.size).toBe(count);
    expect(memory.size).toBe(1);
  });

  it("returns UNKNOWN if the receipt remains absent and never resends", async () => {
    const { input, deps } = await fixture();
    fund();
    fakeChain.faults.timeoutReceipt = true;
    await runBooking(deps, input, () => undefined);
    const count = fakeChain.transactions.size;
    const result = await resumeBooking(deps, input, () => undefined);

    expect(result.reason).toBe("UNKNOWN");
    expect(result.hash).toBeDefined();
    expect(fakeChain.transactions.size).toBe(count);
    expect(memory.size).toBe(1);
  });

  it.each([
    ["application", "APPROVED_APP_REVERT"],
    ["sponsor", "SPONSOR_DECLINED"],
  ])("classifies a %s revert after reload using evidence", async (kind, reason) => {
    const { input, deps } = await fixture();
    fund();
    if (kind === "sponsor") {
      fakeChain.pros.set(sessionKey.address.toLowerCase(), 10n ** 18n);
      fakeChain.faults.sponsorDeclined = true;
    } else {
      fakeChain.faults.applicationRevert = true;
    }
    fakeChain.faults.timeoutReceipt = true;
    await runBooking(deps, input, () => undefined);
    fakeChain.faults.timeoutReceipt = false;
    const count = fakeChain.transactions.size;
    const result = await resumeBooking(deps, input, () => undefined);

    expect(result.reason).toBe(reason);
    expect(result.receiptStatus).toBe("reverted");
    expect(fakeChain.transactions.size).toBe(count);
    expect(memory.size).toBe(0);
  });
});
