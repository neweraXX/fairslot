import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyTx, payerLabel, VOUCHER_SPONSOR } from "./classify.js";

test("labels the voucher payer without changing fee confidence", () => {
  assert.equal(payerLabel(VOUCHER_SPONSOR),
    `FairSlotVoucherSponsor (${VOUCHER_SPONSOR})`);
  const result = classifyTx({ receiptStatus: 1, txType: "0x53", payer: VOUCHER_SPONSOR });
  assert.equal(result.classification, "SUCCESS");
  assert.equal(result.feeAttribution, "UNKNOWN");
});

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
  assert.equal(result.classification, "UNKNOWN");
});

test("attributes sender-paid gas to sponsor decline", () => {
  const result = classifyTx({
    receiptStatus: 0,
    senderBalanceBefore: 100n,
    senderBalanceAfter: 90n,
    gasUsed: 10n,
    effectiveGasPrice: 1n,
  });
  assert.equal(result.classification, "UNKNOWN");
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
  assert.equal(result.classification, "UNKNOWN");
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
  assert.equal(result.classification, "UNKNOWN");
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

test("ordinary transaction reverts are classified as self paid", () => {
  assert.equal(classifyTx({ receiptStatus: 0, txType: "0x2" }).classification, "APP_REVERT_SELF_PAID");
});

test("receipt overrides a stale timeout flag", () => {
  const result = classifyTx({ receiptStatus: 1, timedOut: true });
  assert.equal(result.outcome, "SUCCESS");
  assert.equal(result.classification, "SUCCESS");
});

test("sponsor reservation requires matching approval, payer, and exact reserved quota", () => {
  const result = classifyTx({ receiptStatus: 0, txType: "0x53", payer: "0x1",
    sponsorApproved: true, remainingBudgetBefore: 100n, remainingBudgetAfter: 80n,
    gasLimit: 10n, maxFeePerGas: 2n });
  assert.equal(result.feeAttribution, "SPONSOR_RESERVED");
  assert.match(result.attributionLabel!, /not an actual fee debit/);
});

test("whole-block inference is explicitly qualified", () => {
  const result = classifyTx({ receiptStatus: 0, txType: "0x53", payer: "0x1",
    senderBalanceBefore: 50n, senderBalanceAfter: 40n,
    senderNonceBefore: 4n, senderNonceAfter: 5n, otherTransactionsToSender: false });
  assert.equal(result.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.match(result.attributionLabel!, /internal transfers cannot be excluded/);
});

// §6b.3 (clarified 11/12): attribution is a confidence level; who paid is decided by numbers.
const isolatedRevert = {
  receiptStatus: 0, txType: "0x53", payer: "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356",
  gasUsed: 50_000n, effectiveGasPrice: 1_000_000_000n,
  senderNonceBefore: 7n, senderNonceAfter: 8n, otherTransactionsToSender: false,
} as const;

test("inferred level with zero sender debit means the sponsor approved and the app reverted", () => {
  const result = classifyTx({ ...isolatedRevert, senderBalanceBefore: 1n, senderBalanceAfter: 1n });
  assert.equal(result.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.equal(result.classification, "APPROVED_APP_REVERT");
});

test("inferred level with the exact fee debited from the sender means the sponsor declined", () => {
  const fee = 50_000n * 1_000_000_000n;
  const result = classifyTx({ ...isolatedRevert, senderBalanceBefore: fee + 1n, senderBalanceAfter: 1n });
  assert.equal(result.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.equal(result.classification, "SPONSOR_DECLINED");
});

test("inferred level with an unexplained sender delta stays unknown", () => {
  const result = classifyTx({ ...isolatedRevert, senderBalanceBefore: 10_000n, senderBalanceAfter: 1n });
  assert.equal(result.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.equal(result.classification, "UNKNOWN");
});

test("a sender that is not isolated in its block gives no fee attribution", () => {
  const result = classifyTx({ ...isolatedRevert, otherTransactionsToSender: true, senderBalanceBefore: 1n, senderBalanceAfter: 1n });
  assert.equal(result.feeAttribution, "UNKNOWN");
  assert.equal(result.classification, "UNKNOWN");
});
