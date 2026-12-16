import { afterEach, describe, expect, it } from "vitest";
import { getOffers } from "../lib/relay";
import { createLiveFlowDependencies } from "../lib/flows/live";
import { runBooking } from "../lib/flows/booking";
import { runCancel } from "../lib/flows/cancel";
import { runRate } from "../lib/flows/rate";
import { fakeChain } from "./fakeChain";
import { fakeRelay } from "./fakeRelay";
import { config } from "../config";
import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";

const owner = privateKeyToAccount(`0x${"31".repeat(32)}`);
const key = privateKeyToAccount(`0x${"32".repeat(32)}`);
const memory = new Map<string, string>();
const storage = {
  get: (name: string) => memory.get(name) ?? null,
  set: (name: string, value: string) => memory.set(name, value),
  remove: (name: string) => memory.delete(name),
};

function reset(): void {
  fakeChain.reset();
  fakeRelay.reset();
  memory.clear();
}

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const response = await fakeChain.fetch("http://fake-rpc", {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = (await response.json()) as {
    result?: unknown;
    error?: unknown;
  };
  if (payload.error) throw new Error(JSON.stringify(payload.error));
  return payload.result;
}

async function bookOnce() {
  const manifest = await getOffers();
  const row = manifest.offers[0];
  if (!row) throw new Error("MockOfferUnavailable");
  const offer = Object.fromEntries(
    Object.entries(row.offer).map(([name, value]) => [
      name,
      ["start", "end", "deposit", "cancelBy", "offerId", "expiry"].includes(
        name,
      )
        ? BigInt(value as string)
        : value,
    ]),
  ) as typeof row.offer;
  const signer = {
    address: owner.address,
    signTypedData: (typed: never) => owner.signTypedData(typed),
  };
  const input = {
    offer,
    shopSignature: row.shopSignature,
    owner: signer,
    sessionKey: key,
    sponsor: config.customerSponsor,
  };
  const deps = createLiveFlowDependencies(() => signer);
  const result = await runBooking({ ...deps, storage }, input, () => undefined);
  return { deps, input, result };
}

afterEach(reset);

describe("fake JSON-RPC contract behavior", () => {
  it("rates a funded booking through the live 0x53 adapter after end", async () => {
    const booked = await bookOnce();
    if (!booked.result.bookingId) throw new Error("BookingIdUnavailable");
    const record = await booked.deps.rpc.readBooking(booked.result.bookingId);
    fakeChain.timestamp = record.end!;
    const rated = await runRate({ ...booked.deps, storage }, {
      bookingId: booked.result.bookingId, owner: booked.input.owner,
      sessionKey: key, stars: 5, comment: " café 🌟 ",
    }, () => undefined);
    expect(rated.step).toBe("confirmed");
    expect((await booked.deps.rpc.readBooking(booked.result.bookingId)).rated).toBe(true);
  });
  it("returns the configured Pharos chain id", async () => {
    expect(await rpc("eth_chainId")).toBe(`0x${config.chainId.toString(16)}`);
  });

  it("returns block timestamps and advances height after a booking", async () => {
    const before = await rpc("eth_blockNumber");
    const booked = await bookOnce();

    expect(booked.result.step).toBe("confirmed");
    expect(await rpc("eth_blockNumber")).not.toBe(before);
    const latest = (await rpc("eth_getBlockByNumber", ["latest", false])) as {
      timestamp: string;
    };
    expect(BigInt(latest.timestamp)).toBeGreaterThan(0n);
  });

  it("returns a type 0x53 transaction with the designated sponsor payer", async () => {
    await bookOnce();
    const tx = [...fakeChain.transactions.values()][0];
    if (!tx) throw new Error("MockTransactionUnavailable");
    const result = (await rpc("eth_getTransactionByHash", [tx.hash])) as {
      type: string;
      payer: Address;
    };

    expect(result.type).toBe("0x53");
    expect(result.payer.toLowerCase()).toBe(
      config.customerSponsor.toLowerCase(),
    );
  });

  it("returns canonical receipt logs for the Booked event", async () => {
    await bookOnce();
    const tx = [...fakeChain.transactions.values()].at(-1);
    if (!tx) throw new Error("MockTransactionUnavailable");
    const receipt = (await rpc("eth_getTransactionReceipt", [tx.hash])) as {
      status: string;
      logs: Array<{ address: Address; topics: string[] }>;
    };

    expect(receipt.status).toBe("0x1");
    expect(receipt.logs.some((log) => log.address === config.book)).toBe(true);
    expect(receipt.logs.some((log) => log.address === config.token)).toBe(true);
  });

  it("includes the booked hash when a block is requested with transactions", async () => {
    await bookOnce();
    const tx = [...fakeChain.transactions.values()].at(-1);
    if (!tx) throw new Error("MockTransactionUnavailable");
    const block = (await rpc("eth_getBlockByNumber", [
      `0x${tx.blockNumber.toString(16)}`,
      true,
    ])) as {
      transactions: Array<{ hash: string }>;
    };

    expect(block.transactions.map((entry) => entry.hash)).toContain(tx.hash);
  });

  it("filters Book logs by address and requested block interval", async () => {
    await bookOnce();
    const fromBlock = `0x${(fakeChain.blockNumber - 1n).toString(16)}`;
    const toBlock = `0x${fakeChain.blockNumber.toString(16)}`;
    const logs = (await rpc("eth_getLogs", [
      { address: config.book, fromBlock, toBlock },
    ])) as Array<{
      address: Address;
    }>;

    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((log) => log.address === config.book)).toBe(true);
  });

  it("returns the funded booking state through the live adapter", async () => {
    const booked = await bookOnce();
    if (!booked.result.bookingId) throw new Error("BookingIdUnavailable");
    const record = await booked.deps.rpc.readBooking(booked.result.bookingId);

    expect(record.state).toBe(1);
    expect(record.owner).toBe(owner.address);
    expect(record.amount).toBe(booked.input.offer.deposit);
  });

  it("refunds the full deposit and persists a terminal state after cancel", async () => {
    const booked = await bookOnce();
    if (!booked.result.bookingId) throw new Error("BookingIdUnavailable");
    const record = await booked.deps.rpc.readBooking(booked.result.bookingId);
    const cancelled = await runCancel(
      { ...booked.deps, storage },
      {
        bookingId: booked.result.bookingId,
        owner: booked.input.owner,
        sessionKey: key,
        sponsor: config.customerSponsor,
        record,
      },
      () => undefined,
    );

    expect(cancelled.step).toBe("confirmed");
    expect(fakeChain.tokens.get(owner.address.toLowerCase())).toBe(50_000_000n);
    expect(
      (await booked.deps.rpc.readBooking(booked.result.bookingId)).state,
    ).toBe(2);
  });

  it("publishes a relay offer signed by the configured shop key", async () => {
    const manifest = await getOffers();
    const offer = manifest.offers[0];

    expect(offer?.shopSignature).toMatch(/^0x[\da-f]{130}$/i);
    expect(offer?.offer.shop).toBe(config.shopAddress);
  });

  it("returns false for willPay when the fake sponsor declines preflight", async () => {
    fakeChain.faults.sponsorWillPayFalse = true;
    const result = await rpc("eth_call", [
      {
        to: config.targetedSponsor,
        data: "0x1e0cf379",
      },
      "latest",
    ]);

    expect(result).toBe(`0x${"0".repeat(64)}`);
  });

  it("returns true for willPay while the sponsor accepts preflight", async () => {
    const result = await rpc("eth_call", [
      {
        to: config.targetedSponsor,
        data: "0x1e0cf379",
      },
      "latest",
    ]);

    expect(result).toBe(`0x${"0".repeat(63)}1`);
  });

  it("keeps block scoped PROS snapshots stable around a sponsored booking", async () => {
    const initialBlock = fakeChain.blockNumber;
    await bookOnce();
    const before = await rpc("eth_getBalance", [
      key.address,
      `0x${initialBlock.toString(16)}`,
    ]);
    const after = await rpc("eth_getBalance", [
      key.address,
      `0x${fakeChain.blockNumber.toString(16)}`,
    ]);

    expect(BigInt(String(before))).toBe(1n);
    expect(BigInt(String(after))).toBe(1n);
  });
});
