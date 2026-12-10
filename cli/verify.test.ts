import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { Hex } from "viem";
import {
  verifyEvidenceRecord,
  type JsonRecord,
  type ReadonlyRpc,
} from "./verify.js";

interface FixtureTransaction {
  hash: Hex;
  tx: JsonRecord;
  receipt: JsonRecord;
}

function fixtureRows(): FixtureTransaction[] {
  return JSON.parse(
    requireFixtureText("sdk/test/fixtures/atlantic-0x53-txs.json"),
  ) as FixtureTransaction[];
}

function requireFixtureText(path: string): string {
  // Tests run from the repository root after build.
  return readFileSync(path, "utf8");
}

import { readFileSync } from "node:fs";

function makeRpc(fixture: FixtureTransaction, codeOverride?: Hex): ReadonlyRpc {
  return {
    async call<T>(method: string): Promise<T> {
      let result: unknown;
      if (method === "eth_getTransactionByHash") {
        result = fixture.tx;
      } else if (method === "eth_getTransactionReceipt") {
        result = fixture.receipt;
      } else if (method === "eth_getCode") {
        result = codeOverride ?? "0x";
      } else {
        throw new Error(`Unexpected method ${method}`);
      }
      return result as T;
    },
  };
}

async function artifactCode(path: string): Promise<Hex> {
  const artifact = JSON.parse(await readFile(path, "utf8")) as {
    deployedBytecode: { object: string };
  };
  return `0x${artifact.deployedBytecode.object.replace(/^0x/, "")}` as Hex;
}

test("passes all seven real Atlantic transactions against a mock RPC", async () => {
  const rows = fixtureRows();
  assert.equal(rows.length, 7);
  for (const row of rows) {
    const target = String(row.tx.to).toLowerCase();
    const code = target.includes("d40c93")
      ? await artifactCode("out/FairSlotToken.sol/FairSlotToken.json")
      : target.includes("19f36b")
        ? await artifactCode("out/FairSlotBook.sol/FairSlotBook.json")
        : "0x";
    const result = await verifyEvidenceRecord(
      row as unknown as JsonRecord,
      makeRpc(row, code),
    );
    assert.equal(result.passed, true, `${row.hash}: ${result.reason}`);
  }
});

test("fails when transaction hash differs from fixture", async () => {
  const row = fixtureRows()[0]!;
  const altered = { ...row, hash: `0x${"ff".repeat(32)}` };
  const result = await verifyEvidenceRecord(
    altered as unknown as JsonRecord,
    makeRpc(row),
  );
  assert.equal(result.passed, false);
  assert.match(result.reason, /differs/);
});

test("fails when the recorded receipt status differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = { ...row, status: "0x0" };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when the recorded block hash differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = { ...row, blockHash: `0x${"22".repeat(32)}` };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when the recorded sender differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = {
    ...row,
    from: "0x0000000000000000000000000000000000000009",
  };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when the recorded destination differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = { ...row, to: "0x0000000000000000000000000000000000000009" };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when the recorded payer differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = {
    ...row,
    payer: "0x0000000000000000000000000000000000000009",
  };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when gas used differs", async () => {
  const row = fixtureRows()[0]!;
  const altered = { ...row, gasUsed: "1" };
  const result = await verifyEvidenceRecord(altered, makeRpc(row));
  assert.equal(result.passed, false);
});

test("fails when runtime bytecode differs from the build artifact", async () => {
  const row = fixtureRows().find((item) =>
    String(item.tx.to).toLowerCase().includes("d40c93"),
  )!;
  const result = await verifyEvidenceRecord(
    row as unknown as JsonRecord,
    makeRpc(row, "0x6000"),
  );
  assert.equal(result.passed, false);
  assert.equal(result.codeCheck?.passed, false);
});

test("fails when the RPC has no transaction or receipt", async () => {
  const row = fixtureRows()[0]!;
  const emptyRpc: ReadonlyRpc = {
    async call<T>(): Promise<T> {
      return null as T;
    },
  };
  const result = await verifyEvidenceRecord(
    row as unknown as JsonRecord,
    emptyRpc,
  );
  assert.equal(result.passed, false);
  assert.match(result.reason, /not found/);
});
