import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { RelayEngine, type LedgerRow, type RelayAdapter } from "./engine.js";
import { domainRelay } from "../sdk/typed.js";
const key = `0x${"00".repeat(31)}01` as Hex;
const k = privateKeyToAccount(key);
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
      return opts.reconcile ?? "pending";
    },
    async balance() {
      return opts.balance ?? 100n;
    },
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
  return k.signTypedData({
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
    assert.equal(r1.hash, r2.hash);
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
      /DailyBudgetExceeded/,
    );
    await assert.rejects(budget.activate(c2, await sign(c2)), /ChallengeUsed/);
    assert.equal(a.broadcasts, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
