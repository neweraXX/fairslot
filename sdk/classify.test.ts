import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyTx } from "./classify.js";

interface FixtureStep {
  payer: string;
  snapshotBefore: { senderBalanceWei: string };
  snapshotAfter: { senderBalanceWei: string };
  forensics: {
    statusRaw: number;
    gasUsed: string;
    actualGasFeeWei: string;
  };
}

test("attributes a reverted app transaction from sender and payer evidence", () => {
  const result = classifyTx({
    receiptStatus: 0,
    senderBalanceBefore: 100n,
    senderBalanceAfter: 100n,
    gasUsed: 10n,
    effectiveGasPrice: 1n,
    payer: "0x0000000000000000000000000000000000000001",
  });
  assert.equal(result.classification, "APPROVED_APP_REVERT");
});

test("attributes sender-paid gas to sponsor decline", () => {
  const result = classifyTx({
    receiptStatus: 0,
    senderBalanceBefore: 100n,
    senderBalanceAfter: 90n,
    gasUsed: 10n,
    effectiveGasPrice: 1n,
  });
  assert.equal(result.classification, "SPONSOR_DECLINED");
});

test("does not misclassify a one-wei sender loss as a complete fee payment", () => {
  const result = classifyTx({
    receiptStatus: 0,
    senderBalanceBefore: 1n,
    senderBalanceAfter: 0n,
    gasUsed: 30_000n,
    effectiveGasPrice: 1n,
    payer: "0x0000000000000000000000000000000000000001",
  });
  assert.equal(result.classification, "UNKNOWN");
  assert.match(result.reason, /balance fell by 1 wei/);
});

test("keeps RPC rejection and timeout as separate outcomes", () => {
  assert.equal(
    classifyTx({ rpcErrorCode: 80004 }).classification,
    "RPC_REJECTED",
  );
  assert.equal(classifyTx({ timedOut: true }).classification, "TIMEOUT");
});

test("requires transaction-local evidence for failed receipts", () => {
  const result = classifyTx({ receiptStatus: 0 });
  assert.equal(result.classification, "UNKNOWN");
  assert.match(result.reason, /balance|fee/i);
});

test("uses Atlantic challenge fixture for a sponsor decline", () => {
  const document = JSON.parse(
    readFileSync("sdk/test/fixtures/challenge-01-isolation.json", "utf8"),
  ) as { cSpoofAttempt: FixtureStep };
  const step = document.cSpoofAttempt;
  const gasUsed = BigInt(step.forensics.gasUsed);
  const gasPrice = BigInt(step.forensics.actualGasFeeWei) / gasUsed;
  const result = classifyTx({
    receiptStatus: step.forensics.statusRaw,
    senderBalanceBefore: BigInt(step.snapshotBefore.senderBalanceWei),
    senderBalanceAfter: BigInt(step.snapshotAfter.senderBalanceWei),
    gasUsed,
    effectiveGasPrice: gasPrice,
  });
  assert.equal(result.classification, "SPONSOR_DECLINED");
});

test("uses Atlantic challenge fixture for approved app revert", () => {
  const document = JSON.parse(
    readFileSync(
      "sdk/test/fixtures/challenge-02-ledger-forensics.json",
      "utf8",
    ),
  ) as {
    aRevertStep: {
      payer: string;
      forensics: {
        statusRaw: number;
        gasUsed: string;
        actualGasFeeWei: string;
      };
    };
  };
  const step = document.aRevertStep;
  const gasUsed = BigInt(step.forensics.gasUsed);
  const gasPrice = BigInt(step.forensics.actualGasFeeWei) / gasUsed;
  const result = classifyTx({
    receiptStatus: step.forensics.statusRaw,
    senderBalanceBefore: 10n,
    senderBalanceAfter: 10n,
    gasUsed,
    effectiveGasPrice: gasPrice,
    payer: step.payer,
  });
  assert.equal(result.classification, "APPROVED_APP_REVERT");
});

test("uses Atlantic control fixture for success", () => {
  const document = JSON.parse(
    readFileSync("sdk/test/fixtures/b-control.json", "utf8"),
  ) as { forensics: { statusRaw: number } };
  assert.equal(
    classifyTx({ receiptStatus: document.forensics.statusRaw }).classification,
    "SUCCESS",
  );
});
