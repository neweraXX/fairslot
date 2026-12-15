import { afterEach, describe, expect, it } from "vitest";
import { keccak256, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getOffers } from "../lib/relay";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { runBooking } from "../lib/flows/booking";
import { runCancel } from "../lib/flows/cancel";
import { fakeChain } from "./fakeChain";
import { fakeRelay } from "./fakeRelay";
import type { Offer } from "@sdk/typed";
import { config } from "../config";

const ownerAccount = privateKeyToAccount(`0x${"31".repeat(32)}`);
const sessionAccount = privateKeyToAccount(`0x${"32".repeat(32)}`);
const memory = new Map<string, string>();
const storage = {
  get: (key: string) => memory.get(key) ?? null,
  set: (key: string, value: string) => memory.set(key, value),
  remove: (key: string) => memory.delete(key),
};

function offerValue(value: Offer): Offer {
  return {
    ...value,
    start: BigInt(value.start),
    end: BigInt(value.end),
    deposit: BigInt(value.deposit),
    cancelBy: BigInt(value.cancelBy),
    offerId: BigInt(value.offerId),
    expiry: BigInt(value.expiry),
  };
}

async function loadOffer() {
  const manifest = await getOffers();
  const row = manifest.offers[0];
  if (!row) throw new Error("MockOfferUnavailable");
  return { ...row, offer: offerValue(row.offer) };
}

function makeInput(offer: Offer, signature: `0x${string}`) {
  return {
    offer,
    shopSignature: signature,
    owner: {
      address: ownerAccount.address,
      signTypedData: (typed: never) => ownerAccount.signTypedData(typed),
    },
    sessionKey: sessionAccount,
    sponsor: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66" as Address,
  };
}

function fundForBooking() {
  fakeChain.tokens.set(ownerAccount.address.toLowerCase(), 10_000_000n);
  fakeChain.allowances.set(
    `${ownerAccount.address.toLowerCase()}:${config.book.toLowerCase()}`,
    10_000_000n,
  );
}

async function executeBooking(offer: Offer, signature: `0x${string}`) {
  const input = makeInput(offer, signature);
  const deps = createLiveFlowDependencies(() => input.owner);
  return runBooking({ ...deps, storage }, input, () => undefined);
}

afterEach(() => {
  fakeChain.reset();
  fakeRelay.reset();
  memory.clear();
});

describe("mock JSON-RPC and relay through production flow code", () => {
  it("claims sUSD, signs a permit and BookIntent, then confirms matching evidence", async () => {
    const row = await loadOffer();
    const deps = createLiveFlowDependencies(
      () => makeInput(row.offer, row.shopSignature).owner,
    );
    expect(
      await deps.rpc.slotState(row.offer),
      JSON.stringify([...fakeChain.slots]),
    ).toBe(0n);
    const result = await runBooking(
      { ...deps, storage },
      makeInput(row.offer, row.shopSignature),
      () => undefined,
    );

    expect(
      result.step,
      JSON.stringify(result, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ).toBe("confirmed");
    expect(result.evidence?.validity).toBe("VALID");
    expect(result.evidence?.eventStatus).toBe("MATCHED");
    expect(fakeChain.tokens.get(ownerAccount.address.toLowerCase())).toBe(
      45_000_000n,
    );
    expect(fakeChain.transactions.size).toBe(2);
    expect(fakeChain.transactions.size).toBeGreaterThan(0);
  });

  it("uses existing sUSD and allowance without claim or permit signatures", async () => {
    const row = await loadOffer();
    fakeChain.tokens.set(ownerAccount.address.toLowerCase(), 7_000_000n);
    fakeChain.allowances.set(
      `${ownerAccount.address.toLowerCase()}:0x19f36bce7ed1837922262f54fcb704ee8acb826c`,
      6_000_000n,
    );
    const deps = createLiveFlowDependencies(
      () => makeInput(row.offer, row.shopSignature).owner,
    );
    const result = await runBooking(
      { ...deps, storage },
      makeInput(row.offer, row.shopSignature),
      () => undefined,
    );

    expect(
      result.step,
      JSON.stringify(result, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ).toBe("confirmed");
    expect(fakeChain.transactions.size).toBe(1);
    expect(fakeChain.tokens.get(ownerAccount.address.toLowerCase())).toBe(
      2_000_000n,
    );
  });

  it("refunds a funded booking through a 0x53 cancel transaction", async () => {
    const row = await loadOffer();
    const deps = createLiveFlowDependencies(
      () => makeInput(row.offer, row.shopSignature).owner,
    );
    const booked = await runBooking(
      { ...deps, storage },
      makeInput(row.offer, row.shopSignature),
      () => undefined,
    );
    if (!booked.bookingId) throw new Error("BookingIdUnavailable");
    const record = await deps.rpc.readBooking(booked.bookingId);
    const cancelled = await runCancel(
      { ...deps, storage },
      {
        bookingId: booked.bookingId,
        owner: makeInput(row.offer, row.shopSignature).owner,
        sessionKey: sessionAccount,
        sponsor: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66" as Address,
        record,
      },
      () => undefined,
    );

    expect(
      cancelled.step,
      JSON.stringify(cancelled, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ).toBe("confirmed");
    expect(cancelled.evidence?.eventStatus).toBe("MATCHED");
    expect(cancelled.hash).toMatch(/^0x[\da-f]{64}$/i);
    expect(cancelled.evidence?.status).toBe(1);
    expect(
      cancelled.evidence?.events?.some(
        (event) => event.name === "CustomerCancelled",
      ),
    ).toBe(true);
    expect(cancelled.evidence?.ownerTokenBalanceAfter).toBe("50000000");
    expect(fakeChain.tokens.get(ownerAccount.address.toLowerCase())).toBe(
      50_000_000n,
    );
  });

  it("preserves offer hashes from signed mock offers", async () => {
    const row = await loadOffer();
    const hash = keccak256(new TextEncoder().encode(row.resourceName));

    expect(row.offer.resourceId).toBe(hash);
    expect(row.shopSignature).toMatch(/^0x[\da-f]{130}$/i);
  });

  it("classifies sponsor refusal from the session key balance debit", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.pros.set(sessionAccount.address.toLowerCase(), 10n ** 18n);
    fakeChain.faults.sponsorDeclined = true;

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason, JSON.stringify(result)).toBe("SPONSOR_DECLINED");
    expect(fakeChain.transactions.size).toBe(1);
  });

  it("identifies an application revert when the sponsor did not debit K", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.faults.applicationRevert = true;

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason, JSON.stringify(result)).toBe("APPROVED_APP_REVERT");
  });

  it("blocks a sponsor preflight denial before any broadcast", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.faults.sponsorWillPayFalse = true;

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason).toBe("PreflightBlocked");
    expect(fakeChain.transactions.size).toBe(0);
  });

  it("keeps the pending hash after receipt timeout and never resends", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.faults.timeoutReceipt = true;

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason).toBe("TIMEOUT");
    expect(fakeChain.transactions.size).toBe(1);
    expect(memory.size).toBe(1);
  });

  it("distinguishes a slot taken before signing from an expired offer", async () => {
    fakeChain.faults.bookedBeforeStart = true;
    const row = await loadOffer();
    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason).toBe("SlotTaken");
    expect(fakeChain.transactions.size).toBe(0);
  });

  it("blocks an expired signed offer before activation or signing", async () => {
    fakeChain.faults.offerExpired = true;
    const row = await loadOffer();
    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.reason).toBe("OfferExpired");
    expect(fakeChain.transactions.size).toBe(0);
  });

  it("retries relay 429 then 503 according to Retry-After", async () => {
    fakeRelay.faultResponses.push(429, 503);
    const row = await loadOffer();

    expect(row.offer.shop).toBe(config.shopAddress);
    expect(fakeRelay.faultResponses).toHaveLength(0);
  });

  it("reuses an already activated session key without another activation transfer", async () => {
    const row = await loadOffer();
    fakeRelay.active.add(sessionAccount.address.toLowerCase());
    fakeChain.fundSession(sessionAccount.address);
    fundForBooking();

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.step).toBe("confirmed");
    expect(fakeChain.transactions.size).toBe(1);
  });

  it.each([
    [4001, "UserRejected"],
    [4100, "Unauthorized"],
  ])(
    "keeps the selected offer when wallet signing returns %s",
    async (code, reason) => {
      const row = await loadOffer();
      fundForBooking();
      const input = makeInput(row.offer, row.shopSignature);
      input.owner.signTypedData = async () => {
        throw Object.assign(new Error("Wallet request failed"), { code });
      };
      const deps = createLiveFlowDependencies(() => input.owner);

      const result = await runBooking(
        { ...deps, storage },
        input,
        () => undefined,
      );

      expect(result.reason).toBe(reason);
      expect(input.offer.offerId).toBe(row.offer.offerId);
      expect(fakeChain.transactions.size).toBe(0);
    },
  );

  it("does not confirm when Booked is emitted by the wrong contract", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.faults.wrongBookedEmitter = true;

    const result = await executeBooking(row.offer, row.shopSignature);

    expect(result.step).toBe("failed");
    expect(result.reason).toBe("UNKNOWN");
  });

  it("stops before broadcast if the connected wallet changes during setup", async () => {
    const row = await loadOffer();
    fundForBooking();
    const input = makeInput(row.offer, row.shopSignature);
    let accountReads = 0;
    const deps = createLiveFlowDependencies(() => {
      accountReads += 1;
      return accountReads > 1
        ? {
            ...input.owner,
            address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address,
          }
        : input.owner;
    });

    const result = await runBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );

    expect(result.reason).toBe("AccountChanged");
    expect(fakeChain.transactions.size).toBe(0);
  });

  it.each([
    ["shop", (offer: Offer) => ({ ...offer, shop: ownerAccount.address })],
    ["deposit", (offer: Offer) => ({ ...offer, deposit: offer.deposit + 1n })],
    [
      "resource grid",
      (offer: Offer) => ({
        ...offer,
        resourceId: `0x${"ab".repeat(32)}` as `0x${string}`,
      }),
    ],
    [
      "cancellation deadline",
      (offer: Offer) => ({ ...offer, cancelBy: offer.cancelBy + 1n }),
    ],
  ])(
    "rejects a signed offer with a changed %s before signing",
    async (_label, mutate) => {
      const row = await loadOffer();
      const input = makeInput(mutate(row.offer), row.shopSignature);
      let ownerSignatures = 0;
      input.owner.signTypedData = async () => {
        ownerSignatures += 1;
        return `0x${"00".repeat(65)}`;
      };
      const deps = createLiveFlowDependencies(() => input.owner);

      const result = await runBooking(
        { ...deps, storage },
        input,
        () => undefined,
      );

      expect(result.step).toBe("failed");
      expect(ownerSignatures).toBe(0);
      expect(fakeChain.transactions.size).toBe(0);
    },
  );

  it("recovers a pending transaction after its receipt becomes available", async () => {
    const row = await loadOffer();
    fundForBooking();
    fakeChain.faults.timeoutReceipt = true;
    const input = makeInput(row.offer, row.shopSignature);
    const deps = createLiveFlowDependencies(() => input.owner);
    const pending = await runBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );
    fakeChain.faults.timeoutReceipt = false;
    const transactionCount = fakeChain.transactions.size;

    const { resumeBooking } = await import("../lib/flows/booking");
    const resumed = await resumeBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );

    expect(pending.reason).toBe("TIMEOUT");
    expect(resumed.step).toBe("confirmed");
    expect(fakeChain.transactions.size).toBe(transactionCount);
  });

  it("does not cancel after the chain deadline", async () => {
    const row = await loadOffer();
    const input = makeInput(row.offer, row.shopSignature);
    const deps = createLiveFlowDependencies(() => input.owner);
    const booked = await runBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );
    if (!booked.bookingId) throw new Error("BookingIdUnavailable");
    const record = await deps.rpc.readBooking(booked.bookingId);
    fakeChain.timestamp = record.cancelBy;
    const beforeCount = fakeChain.transactions.size;

    const result = await runCancel(
      { ...deps, storage },
      {
        bookingId: booked.bookingId,
        owner: input.owner,
        sessionKey: sessionAccount,
        sponsor: config.customerSponsor,
        record,
      },
      () => undefined,
    );

    expect(result.step).toBe("failed");
    expect(result.message).toContain("CancellationDeadlinePassed");
    expect(fakeChain.transactions.size).toBe(beforeCount);
  });

  it("does not cancel when the booking belongs to another account", async () => {
    const row = await loadOffer();
    const input = makeInput(row.offer, row.shopSignature);
    const deps = createLiveFlowDependencies(() => input.owner);
    const booked = await runBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );
    if (!booked.bookingId) throw new Error("BookingIdUnavailable");
    const record = await deps.rpc.readBooking(booked.bookingId);
    const wrongOwner = {
      ...input.owner,
      address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address,
    };
    const beforeCount = fakeChain.transactions.size;

    const result = await runCancel(
      { ...deps, storage },
      {
        bookingId: booked.bookingId,
        owner: wrongOwner,
        sessionKey: sessionAccount,
        sponsor: config.customerSponsor,
        record,
      },
      () => undefined,
    );

    expect(result.step).toBe("failed");
    expect(result.message).toContain("WrongBookingOwner");
    expect(fakeChain.transactions.size).toBe(beforeCount);
  });

  it("refuses a repeat cancel after the booking has reached a final state", async () => {
    const row = await loadOffer();
    const input = makeInput(row.offer, row.shopSignature);
    const deps = createLiveFlowDependencies(() => input.owner);
    const booked = await runBooking(
      { ...deps, storage },
      input,
      () => undefined,
    );
    if (!booked.bookingId) throw new Error("BookingIdUnavailable");
    const record = await deps.rpc.readBooking(booked.bookingId);
    fakeChain.bookings.get(booked.bookingId.toLowerCase())!.state = 2;

    const result = await runCancel(
      { ...deps, storage },
      {
        bookingId: booked.bookingId,
        owner: input.owner,
        sessionKey: sessionAccount,
        sponsor: config.customerSponsor,
        record,
      },
      () => undefined,
    );

    expect(result.step).toBe("failed");
    expect(result.message).toContain("BookingNotFunded");
  });
});
