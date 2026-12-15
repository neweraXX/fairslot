import { describe, expect, it } from "vitest";
import manifest from "../../public/attempts.json" with { type: "json" };
import smoke from "../../../sdk/test/fixtures/app-smoke-1.json" with { type: "json" };
import fixture from "../../../sdk/test/fixtures/atlantic-0x53-txs.json" with { type: "json" };
import boundary from "../../../sdk/test/fixtures/challenge-02-ledger-forensics.json" with { type: "json" };
import control from "../../../sdk/test/fixtures/b-control.json" with { type: "json" };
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
  it("does not fabricate an unbroadcast attempt", () => {
    expect(manifest.unbroadcast).toEqual([]);
    expect(manifest.unbroadcastEvidence).toBe("not recorded");
  });
  it("uses the configured Atlantic contracts", () => {
    expect(manifest.chainId).toBe(688689);
    expect(manifest.book.toLowerCase()).toBe(smoke.book.toLowerCase());
    expect(manifest.token.toLowerCase()).toBe(smoke.token.toLowerCase());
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
    expect(manifest.boundary.map((item) => item.decision)).toEqual(["Approved", "Approved"]);
    expect(manifest.boundary.map((item) => item.expectedStatus)).toEqual([0, 1]);
  });
});

const measurement = readFileSync("../_ref/evidence-copy/measure-2026-12-10T09-03-54-703Z.md", "utf8");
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
