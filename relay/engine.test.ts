import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { RelayEngine, RelayPaused, type LedgerRow, type RelayAdapter } from "./engine.js";
import { domainRelay } from "../sdk/typed.js";
const key = `0x${"00".repeat(31)}01` as Hex;
const k = privateKeyToAccount(key);
const k2 = privateKeyToAccount(`0x${"00".repeat(31)}02` as Hex);
const types = {
  Challenge: [
    { name: "k", type: "address" },
    { name: "nonce", type: "bytes32" },
    { name: "expiry", type: "uint64" },
  ],
} as const;
function adapter(
  opts: {
    balance?: bigint;
    broadcastError?: boolean;
    reconcile?: "confirmed" | "pending" | "unknown";
    beforeBroadcast?: (row: LedgerRow) => Promise<void>;
    relayNonces?: { latest: bigint; pending: bigint };
    receiverState?: { balance: bigint; nonce: bigint };
    dailyChain?: { latestBlock: bigint; timestamps: Map<bigint, bigint>; nonces: Map<bigint, bigint> };
    reconcileFn?: () => Promise<"confirmed" | "pending" | "unknown">;
  } = {},
) {
  let sends = 0,
    broadcasts = 0,
    reconciles = 0;
  const impl: RelayAdapter = {
    async prepareOneWei(to: Address) {
      sends++;
      return {
        rawTx: "0x53c0" as Hex,
        hash: `0x${"ab".repeat(32)}` as Hex,
        nonce: BigInt(sends - 1),
        maxFeeWei: 10n,
      };
    },
    async broadcast(row) {
      broadcasts++;
      await opts.beforeBroadcast?.(row);
      if (opts.broadcastError) throw new Error("timeout");
    },
    async reconcile() {
      reconciles++;
      return opts.reconcileFn ? opts.reconcileFn() : opts.reconcile ?? "pending";
    },
    async balance() {
      return opts.balance ?? 100n;
    },
    ...(opts.relayNonces ? { async relayNonces() { return opts.relayNonces!; } } : {}),
    ...(opts.receiverState ? { async accountState() { return opts.receiverState!; } } : {}),
    ...(opts.dailyChain ? {
      async latestBlockNumber() { return opts.dailyChain!.latestBlock; },
      async blockTimestamp(number: bigint) { const value = opts.dailyChain!.timestamps.get(number); if (value === undefined) throw new Error("block unavailable"); return value; },
      async relayNonceAt(number: bigint) { const value = opts.dailyChain!.nonces.get(number); if (value === undefined) throw new Error("nonce marker unavailable"); return value; },
    } : {}),
  };
  return {
    impl,
    get sends() {
      return sends;
    },
    get broadcasts() {
      return broadcasts;
    },
    get reconciles() {
      return reconciles;
    },
  };
}
async function sign(challenge: ReturnType<RelayEngine["challenge"]>) {
  const account = challenge.k.toLowerCase() === k2.address.toLowerCase() ? k2 : k;
  return account.signTypedData({
    domain: domainRelay(688689),
    types,
    primaryType: "Challenge",
    message: challenge,
  });
}
test("rejects expired and incorrectly signed challenges", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-"));
  try {
    let now = 1_000_000;
    const a = adapter();
    const e = new RelayEngine(
      join(dir, "ledger.jsonl"),
      688689,
      a.impl,
      1n,
      100n,
      () => now,
    );
    await e.load();
    const c = e.challenge(k.address);
    const sig = await sign(c);
    now += 301_000;
    await assert.rejects(e.activate(c, sig), /ChallengeExpired/);
    const c2 = e.challenge(k.address);
    await assert.rejects(
      e.activate(c2, `0x${"00".repeat(65)}` as Hex),
      /InvalidSignature/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("serializes concurrent activation by K and fsyncs ledger before broadcast", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-"));
  try {
    const path = join(dir, "ledger.jsonl");
    let ledgerVisible = false;
    const a = adapter({
      beforeBroadcast: async () => {
        ledgerVisible = (await readFile(path, "utf8")).includes("prepared");
      },
    });
    const e = new RelayEngine(path, 688689, a.impl, 1n, 100n);
    await e.load();
    const c1 = e.challenge(k.address),
      c2 = e.challenge(k.address);
    const [s1, s2] = await Promise.all([sign(c1), sign(c2)]);
    const [r1, r2] = await Promise.all([
      e.activate(c1, s1),
      e.activate(c2, s2),
    ]);
    assert.ok("hash" in r1 && "hash" in r2);
    if ("hash" in r1 && "hash" in r2) assert.equal(r1.hash, r2.hash);
    assert.equal(a.sends, 1);
    assert.equal(a.broadcasts, 1);
    assert.equal(ledgerVisible, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("reconciles an uncertain post-broadcast outcome after restart without rebroadcast", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-"));
  try {
    const path = join(dir, "ledger.jsonl");
    const first = adapter({ broadcastError: true });
    const e = new RelayEngine(path, 688689, first.impl, 1n, 100n);
    await e.load();
    const c = e.challenge(k.address);
    await assert.rejects(e.activate(c, await sign(c)), /timeout/);
    const restarted = adapter({ reconcile: "confirmed" });
    const next = new RelayEngine(path, 688689, restarted.impl, 1n, 100n);
    await next.load();
    assert.equal(restarted.reconciles, 1);
    assert.equal(restarted.sends, 0);
    assert.equal(restarted.broadcasts, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("halts below minimum balance and enforces daily reservation budget", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-"));
  try {
    const low = adapter({ balance: 0n });
    const e = new RelayEngine(
      join(dir, "low.jsonl"),
      688689,
      low.impl,
      1n,
      100n,
    );
    await e.load();
    const c = e.challenge(k.address);
    await assert.rejects(e.activate(c, await sign(c)), /RelayBelowMinimum/);
    const a = adapter();
    const budget = new RelayEngine(
      join(dir, "budget.jsonl"),
      688689,
      a.impl,
      1n,
      5n,
    );
    await budget.load();
    const c2 = budget.challenge(k.address);
    await assert.rejects(
      budget.activate(c2, await sign(c2)),
      /daily_budget_exceeded/,
    );
    await assert.rejects(budget.activate(c2, await sign(c2)), /daily_budget_exceeded/);
    assert.equal(a.broadcasts, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("startup pauses when relay pending nonce is ahead and resumes once reconciled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-pause-"));
  try {
    const nonceState = { latest: 7n, pending: 8n };
    const a = adapter({ relayNonces: nonceState });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n);
    await e.load();
    assert.equal(e.pauseReason, "inflight_unreconciled");
    const challenge = e.challenge(k.address);
    await assert.rejects(e.activate(challenge, await sign(challenge)), RelayPaused);
    nonceState.pending = 7n;
    const retry = e.challenge(k.address);
    const row = await e.activate(retry, await sign(retry));
    assert.ok("hash" in row);
    assert.equal(e.pauseReason, null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("returns already_active when a K already has balance or nonce", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-active-"));
  try {
    const a = adapter({ receiverState: { balance: 1n, nonce: 0n } });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n);
    await e.load();
    const challenge = e.challenge(k.address);
    const result = await e.activate(challenge, await sign(challenge));
    assert.deepEqual(result, { status: "already_active", balanceWei: "1", nonce: "0" });
    assert.equal(a.broadcasts, 0);
    assert.equal(e.hasActivationRecord(k.address), true);
    assert.equal(e.hasActivationRecord(privateKeyToAccount(`0x${"77".repeat(32)}`).address), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("daily sponsor budget uses nonce delta from the pre-UTC-day block marker", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-nonce-budget-"));
  try {
    const now = Date.UTC(2026, 11, 11, 12) ;
    const midnight = BigInt(Date.UTC(2026, 11, 11, 0) / 1000);
    const timestamps = new Map<bigint, bigint>();
    const nonces = new Map<bigint, bigint>();
    for (let i = 0n; i <= 15n; i++) { timestamps.set(i, midnight - 100n + i * 20n); nonces.set(i, i / 2n); }
    const a = adapter({ dailyChain: { latestBlock: 15n, timestamps, nonces }, relayNonces: { latest: 8n, pending: 8n } });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 611n, () => now, 100n);
    await e.load();
    const challenge = e.challenge(k.address);
    const result = await e.activate(challenge, await sign(challenge));
    assert.ok("hash" in result);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("pauses instead of resetting daily budget when the UTC marker nonce cannot be read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-marker-"));
  try {
    const now = Date.UTC(2026, 11, 11, 12);
    const midnight = BigInt(Date.UTC(2026, 11, 11, 0) / 1000);
    const timestamps = new Map<bigint, bigint>();
    for (let i = 0n; i <= 15n; i++) timestamps.set(i, midnight - 100n + i * 20n);
    const nonces = new Map<bigint, bigint>();
    for (let i = 5n; i <= 15n; i++) nonces.set(i, i / 2n);
    const a = adapter({ dailyChain: { latestBlock: 15n, timestamps, nonces }, relayNonces: { latest: 8n, pending: 8n } });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n, () => now, 100n);
    await e.load();
    const challenge = e.challenge(k.address);
    await assert.rejects(e.activate(challenge, await sign(challenge)), /daily_budget_marker_unavailable/);
    assert.equal(e.pauseReason, "daily_budget_marker_unavailable");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("pending activation reservation remains in budget after 24 hours", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-pending-budget-"));
  try {
    let now = Date.UTC(2026, 11, 11, 12);
    const first = adapter({ broadcastError: true });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, first.impl, 1n, 15n, () => now);
    await e.load();
    const c1 = e.challenge(k.address);
    await assert.rejects(e.activate(c1, await sign(c1)), /timeout/);
    now += 25 * 60 * 60 * 1000;
    const c2 = e.challenge(k2.address);
    await assert.rejects(e.activate(c2, await sign(c2)), /daily_budget_exceeded/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("challenge map refuses work at its configured capacity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-map-cap-"));
  try {
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, adapter().impl, 1n, 10n, Date.now, undefined, { challenges: 1 });
    const first = e.challenge(k.address);
    assert.ok(first.nonce);
    assert.throws(() => e.challenge(k.address), /ChallengeCapacityExceeded/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("activation queue rejects work above configured capacity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-queue-cap-"));
  let enteredResolve!: () => void;
  let releaseResolve!: () => void;
  const entered = new Promise<void>((resolve) => { enteredResolve = resolve; });
  const released = new Promise<void>((resolve) => { releaseResolve = resolve; });
  try {
    const a = adapter({ beforeBroadcast: async () => { enteredResolve(); await released; } });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n, Date.now, undefined, { queueDepth: 1 });
    await e.load();
    const c1 = e.challenge(k.address);
    const first = e.activate(c1, await sign(c1));
    await entered;
    const c2 = e.challenge(k2.address);
    await assert.rejects(e.activate(c2, await sign(c2)), /RelayQueueFull/);
    releaseResolve();
    await first;
  } finally { releaseResolve(); await rm(dir, { recursive: true, force: true }); }
});

test("periodic reconciliation updates a broadcast activation while relay remains running", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-periodic-reconcile-"));
  try {
    let checks = 0;
    const a = adapter({ reconcileFn: async () => ++checks >= 2 ? "confirmed" : "pending" });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n);
    await e.load();
    const challenge = e.challenge(k.address);
    await e.activate(challenge, await sign(challenge));
    e.startReconciliation(5);
    await new Promise((resolve) => setTimeout(resolve, 30));
    e.stopReconciliation();
    assert.equal(await e.activationStatus(k.address), "confirmed");
    assert.ok(checks >= 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// §6b.7: pause only for in-flight relay txs the ledger does not know (lost mapping).
test("does not pause for the relay's own known in-flight activation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-known-inflight-"));
  try {
    const nonceState = { latest: 0n, pending: 0n };
    const a = adapter({ relayNonces: nonceState, reconcile: "pending" });
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n);
    await e.load();
    const first = e.challenge(k.address);
    const row = await e.activate(first, await sign(first));
    assert.ok("hash" in row);
    nonceState.pending = 1n; // our own tx is in the mempool, latest has not moved yet
    const second = e.challenge(k2.address);
    const signature = await k2.signTypedData({ domain: domainRelay(688689), types, primaryType: "Challenge", message: second } as never);
    const next = await e.activate(second, signature);
    assert.ok("hash" in next);
    assert.equal(e.pauseReason, null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("finds the UTC-day marker once and reuses it for later activations the same day", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fair-relay-marker-cache-"));
  try {
    const now = Date.UTC(2026, 11, 11, 12);
    const midnight = BigInt(Date.UTC(2026, 11, 11, 0) / 1000);
    const timestamps = new Map<bigint, bigint>();
    const nonces = new Map<bigint, bigint>();
    for (let i = 0n; i <= 15n; i++) { timestamps.set(i, midnight - 100n + i * 20n); nonces.set(i, 0n); }
    let timestampReads = 0;
    const a = adapter({ dailyChain: { latestBlock: 15n, timestamps, nonces }, relayNonces: { latest: 0n, pending: 0n }, reconcile: "pending" });
    const originalTimestamp = a.impl.blockTimestamp!.bind(a.impl);
    a.impl.blockTimestamp = async (n: bigint) => { timestampReads++; return originalTimestamp(n); };
    const e = new RelayEngine(join(dir, "ledger.jsonl"), 688689, a.impl, 1n, 10_000n, () => now, 100n);
    await e.load();
    const afterLoad = timestampReads;
    const c1 = e.challenge(k.address);
    await e.activate(c1, await sign(c1));
    assert.equal(timestampReads, afterLoad, "marker must come from the cache after the first search");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
