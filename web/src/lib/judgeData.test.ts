import { describe, expect, it } from "vitest";
import manifest from "../../public/attempts.json" with { type: "json" };
import smoke from "../../../sdk/test/fixtures/app-smoke-1.json" with { type: "json" };
import fixture from "../../../sdk/test/fixtures/atlantic-0x53-txs.json" with { type: "json" };
import boundary from "../../../sdk/test/fixtures/challenge-02-ledger-forensics.json" with { type: "json" };
import control from "../../../sdk/test/fixtures/b-control.json" with { type: "json" };
import challenge01 from "../../../sdk/test/fixtures/challenge-01-isolation.json" with { type: "json" };
import e2e from "../../../sdk/test/fixtures/e2e-web-2026-12-16.json" with { type: "json" };
import liveBoundaryFile from "../../../evidence/boundary-2026-12-15T12-43-47-657Z.json" with { type: "json" };
import { readFileSync } from "node:fs";
import { keccak256 } from "viem";

describe("published attempts against captured chain evidence", () => {
  for (const [index, attempt] of manifest.attempts.entries()) {
    const step = smoke.steps[index]!;
    const raw = fixture[index]!;
    it(`${attempt.id}: hash and block are the captured receipt`, () => {
      expect(attempt.hash).toBe(raw.hash);
      expect(attempt.hash).toBe(step.hash);
      expect(attempt.blockNumber).toBe(step.blockNumber);
      expect(attempt.blockHash.toLowerCase()).toBe(raw.receipt.blockHash.toLowerCase());
    });
    it(`${attempt.id}: status and sender match the captured transaction`, () => {
      expect(attempt.expectedStatus).toBe(Number(BigInt(raw.receipt.status)));
      expect(attempt.sender.toLowerCase()).toBe(raw.tx.from.toLowerCase());
      expect(attempt.payer?.toLowerCase()).toBe(raw.tx.payer?.toLowerCase());
      expect(raw.tx.type).toBe("0x53");
    });
    it(`${attempt.id}: event topics come from the receipt`, () => {
      const book = raw.receipt.logs.find((log) => log.address.toLowerCase() === smoke.book.toLowerCase());
      const token = raw.receipt.logs.find((log) => log.address.toLowerCase() === smoke.token.toLowerCase());
      expect(attempt.expectedEventTopic).toBe(book?.topics[0] ?? null);
      expect(attempt.bookingId).toBe(book?.topics[1] ?? null);
      expect(attempt.expectedTransferTopic).toBe(token?.topics[0] ?? null);
      expect(attempt.expectedEventDataHash).toBe(book ? keccak256(book.data as `0x${string}`) : null);
      expect(attempt.expectedEventTopics).toEqual(book?.topics ?? null);
      expect(attempt.expectedTransferDataHash).toBe(token ? keccak256(token.data as `0x${string}`) : null);
      expect(attempt.expectedTransferTopics).toEqual(token?.topics ?? null);
    });
    it(`${attempt.id}: owner balances and selector are recorded values`, () => {
      expect(attempt.owner.toLowerCase()).toBe(smoke.roles.owner.toLowerCase());
      expect(attempt.ownerProsBefore).toBe(step.ownerWeiBefore);
      expect(attempt.ownerProsAfter).toBe(step.ownerWeiAfter);
      expect(attempt.input).toBe(raw.tx.input.slice(0, 10));
    });
  }
  it("publishes exactly the captured number of transactions", () => {
    expect(manifest.attempts).toHaveLength(fixture.length);
  });
  it("keeps the recorded book and cancel pair in order", () => {
    expect(manifest.attempts.map((item) => item.action)).toContain("book");
    expect(manifest.attempts.map((item) => item.action)).toContain("cancel");
    expect(manifest.attempts.findIndex((item) => item.action === "book"))
      .toBeLessThan(manifest.attempts.findIndex((item) => item.action === "cancel"));
  });
  it("records the unbroadcast preflight attempt with input, block and decision", () => {
    expect(manifest.unbroadcast).toHaveLength(1);
    const row = manifest.unbroadcast[0]!;
    expect(row.broadcast).toBe("not broadcast");
    expect(row.input).toContain(liveBoundary.preflight.input.from);
    expect(row.decision).toContain("BLOCK");
    expect(row.decision).toContain("SenderAccountNotActivated");
    expect(row.block).not.toBe("");
    expect(manifest.unbroadcastEvidence).toContain("1 recorded");
  });
  it("uses the configured Atlantic contracts", () => {
    expect(manifest.chainId).toBe(688689);
    expect(manifest.book.toLowerCase()).toBe(smoke.book.toLowerCase());
    expect(manifest.token.toLowerCase()).toBe(smoke.token.toLowerCase());
  });
});

const liveBoundary = liveBoundaryFile.result;

describe("manifest schema v2", () => {
  it("declares its version and generation date", () => {
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("every attempt carries the fields the Judge view needs", () => {
    for (const row of [...manifest.attempts, ...manifest.liveAttempts]) {
      for (const key of ["id", "action", "hash", "blockNumber", "blockHash", "owner", "sender", "input", "source"]) {
        expect(row, `${row.id}.${key}`).toHaveProperty(key);
        expect((row as Record<string, unknown>)[key], `${row.id}.${key}`).not.toBeUndefined();
      }
      expect(row.hash).toMatch(/^0x[0-9a-f]{64}$/i);
    }
  });
  it("every measurement names scenario, date, sponsor, sample size and source", () => {
    expect(manifest.measurements.map((item) => item.scenario)).toEqual(["cold", "warm"]);
    for (const item of manifest.measurements) {
      expect(item.n).toBeGreaterThanOrEqual(10);
      expect(item.failures).toBe(0);
      expect(item.sourceFile).toMatch(/^evidence\/measure-.*\.json$/);
      expect(BigInt(item.systemFeeMedianWei)).toBeGreaterThan(0n);
      expect(item.customerProsWei).toBe("0");
    }
  });
  it("the warm and cold numbers equal the evidence files", () => {
    const warm = manifest.measurements.find((item) => item.scenario === "warm")!;
    const cold = manifest.measurements.find((item) => item.scenario === "cold")!;
    expect(warm.systemFeeMedianWei).toBe("397097000000000");
    expect(warm.selfPaySystemFeeMedianWei).toBe("356158000000000");
    expect(cold.systemFeeMedianWei).toBe("611793000000001");
    expect(cold.selfPaySystemFeeMedianWei).toBe("506968000000000");
  });
});

describe("web end-to-end pair (16 Dec 2026)", () => {
  it("publishes the book and cancel receipts of the public run", () => {
    expect(manifest.liveAttempts.map((item) => item.action)).toEqual(["book", "cancel"]);
    expect(manifest.liveAttempts[0]!.hash).toBe(e2e.steps.book.hash);
    expect(manifest.liveAttempts[1]!.hash).toBe(e2e.steps.cancel.hash);
  });
  it("records the customer PROS balance as 0 before and after both steps", () => {
    for (const item of manifest.liveAttempts) {
      expect(item.ownerProsBefore).toBe("0");
      expect(item.ownerProsAfter).toBe("0");
      expect(item.owner.toLowerCase()).toBe(e2e.owner.toLowerCase());
    }
  });
});

describe("challenge-01 boundary rows are the captured receipts", () => {
  it("links the C spoof and the A tamper attempts", () => {
    const spoof = manifest.boundary.find((item) => item.id === "challenge-01-c-spoof");
    const tamper = manifest.boundary.find((item) => item.id === "challenge-01-a-tamper");
    expect(spoof?.hash).toBe(challenge01.cSpoofAttempt.broadcastHash);
    expect(tamper?.hash).toBe(challenge01.aTamperAttempt.broadcastHash);
    expect(spoof?.expectedStatus).toBe(0);
    expect(tamper?.expectedStatus).toBe(0);
  });
});

describe("published boundary evidence", () => {
  it("links the recorded approved app revert", () => {
    const row = manifest.boundary.find((item) => item.id === "challenge-02-app-revert");
    expect(row?.hash).toBe(boundary.aRevertStep.broadcastHash);
    expect(row?.blockNumber).toBe(Number(boundary.aRevertStep.forensics.blockNumber));
    expect(row?.expectedStatus).toBe(0);
  });
  it("links the B control from the challenge fixture", () => {
    const row = manifest.boundary.find((item) => item.id === "b-control");
    expect(row?.hash).toBe(control.broadcastHash);
    expect(row?.blockNumber).toBe(Number(control.forensics.blockNumber));
    expect(row?.expectedStatus).toBe(1);
  });
  it("keeps policy preview decisions separate from receipts", () => {
    expect(manifest.boundary.map((item) => item.decision))
      .toEqual(["InsufficientBudget", "NonZeroValue", "Approved", "Approved"]);
    expect(manifest.boundary.map((item) => item.expectedStatus)).toEqual([0, 0, 0, 1]);
  });
});

const measurement = readFileSync("../evidence/measure-2026-12-10T09-03-54-703Z.md", "utf8");
describe("the Judge measurement is sourced from the cold-run table", () => {
  for (const value of [
    "611793000000001", "506968000000000", "485968000000000",
    "1944866000000000", "10 | 0", "sponsored | cold", "self | cold",
  ]) {
    it(`contains measured value ${value}`, () => {
      expect(measurement).toContain(value);
    });
  }
});
