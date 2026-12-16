import { readFileSync, writeFileSync } from "node:fs";
import { keccak256 } from "viem";

const fixture = JSON.parse(readFileSync("../sdk/test/fixtures/atlantic-0x53-txs.json", "utf8"));
const smoke = JSON.parse(readFileSync("../sdk/test/fixtures/app-smoke-1.json", "utf8"));
const boundary = JSON.parse(readFileSync("../sdk/test/fixtures/challenge-02-ledger-forensics.json", "utf8"));
const control = JSON.parse(readFileSync("../sdk/test/fixtures/b-control.json", "utf8"));
const challenge01 = JSON.parse(readFileSync("../sdk/test/fixtures/challenge-01-isolation.json", "utf8"));
const e2e = JSON.parse(readFileSync("../sdk/test/fixtures/e2e-web-2026-12-16.json", "utf8"));
const liveBoundary = JSON.parse(
  readFileSync("../evidence/boundary-2026-12-15T12-43-47-657Z.json", "utf8"),
).result;
const measureFiles = [
  ["../evidence/measure-2026-12-10T09-03-54-703Z.json", "FaucetSponsor", "2026-12-10"],
  ["../evidence/measure-2026-12-16T06-25-44-945Z.json", "TargetedSponsor", "2026-12-16"],
];
const owner = smoke.roles.owner;
const book = smoke.book;
const token = smoke.token;
const labels = new Map([
  [1, "claim"], [2, "book"], [3, "isolation revert"],
  [4, "cancel"], [5, "rebook"], [6, "shop cancel"], [7, "closed slot revert"],
]);
const attempts = fixture.map((item, index) => {
  const step = smoke.steps[index];
  const bookLog = item.receipt.logs.find((log) => log.address.toLowerCase() === book.toLowerCase());
  const tokenLog = item.receipt.logs.find((log) => log.address.toLowerCase() === token.toLowerCase());
  return {
    id: `app-smoke-${index + 1}`,
    action: labels.get(index + 1),
    hash: item.hash,
    blockNumber: step.blockNumber,
    blockHash: step.blockHash,
    expectedStatus: Number(BigInt(item.receipt.status)),
    expectedEventTopic: bookLog?.topics[0] ?? null,
    bookingId: bookLog?.topics[1] ?? null,
    expectedEventDataHash: bookLog ? keccak256(bookLog.data) : null,
    expectedEventTopics: bookLog?.topics ?? null,
    expectedTransferTopic: tokenLog?.topics[0] ?? null,
    expectedTransferDataHash: tokenLog ? keccak256(tokenLog.data) : null,
    expectedTransferTopics: tokenLog?.topics ?? null,
    owner,
    sender: step.sender,
    payer: item.tx.payer ?? null,
    ownerProsBefore: step.ownerWeiBefore,
    ownerProsAfter: step.ownerWeiAfter,
    input: item.tx.input.slice(0, 10),
    source: "sdk/test/fixtures/app-smoke-1.json",
    rawSource: "sdk/test/fixtures/atlantic-0x53-txs.json",
  };
});
const e2eAttempt = (id, action, step, source) => {
  const bookLog = step.receipt.logs.find((log) => log.address.toLowerCase() === book.toLowerCase());
  const tokenLog = step.receipt.logs.find((log) => log.address.toLowerCase() === token.toLowerCase());
  return {
    id, action, hash: step.hash, blockNumber: step.blockNumber, blockHash: step.blockHash,
    expectedStatus: Number(BigInt(step.receipt.status)),
    expectedEventTopic: bookLog?.topics[0] ?? null,
    bookingId: bookLog?.topics[1] ?? null,
    expectedEventDataHash: bookLog ? keccak256(bookLog.data) : null,
    expectedEventTopics: bookLog?.topics ?? null,
    expectedTransferTopic: tokenLog?.topics[0] ?? null,
    expectedTransferDataHash: tokenLog ? keccak256(tokenLog.data) : null,
    expectedTransferTopics: tokenLog?.topics ?? null,
    owner: e2e.owner, sender: step.tx.from, payer: step.tx.payer ?? null,
    ownerProsBefore: step.ownerProsBefore, ownerProsAfter: step.ownerProsAfter,
    input: step.tx.input.slice(0, 10), source, rawSource: source,
  };
};
const e2eSource = "sdk/test/fixtures/e2e-web-2026-12-16.json";
const e2eAttempts = [
  e2eAttempt("e2e-web-book", "book", e2e.steps.book, e2eSource),
  e2eAttempt("e2e-web-cancel", "cancel", e2e.steps.cancel, e2eSource),
];
const measurements = measureFiles.map(([file, sponsor, date]) => {
  const run = JSON.parse(readFileSync(file, "utf8"));
  const pick = (branch) => run.summaries.find((item) => item.branch === branch);
  const sponsored = pick("sponsored");
  const self = pick("self");
  return {
    scenario: sponsored.warmth, date, sponsor, n: sponsored.sampleCount,
    failures: sponsored.incompleteCycleCount + self.incompleteCycleCount,
    customerProsWei: sponsored.customerProsWei.median,
    selfPayCustomerProsWei: self.customerProsWei.median,
    systemFeeMedianWei: sponsored.systemFeeWei.median,
    selfPaySystemFeeMedianWei: self.systemFeeWei.median,
    reservationMedianWei: sponsored.quotaReservedWei.median,
    sourceFile: file.replace("../", ""),
  };
});
const boundaryAttempt = (id, action, step, source) => ({
  id, action, hash: step.broadcastHash ?? step.forensics.txHash,
  blockNumber: Number(step.forensics.blockNumber),
  expectedStatus: step.forensics.statusRaw,
  sender: step.sender,
  payer: step.payer,
  type: step.forensics.type,
  inputSelector: step.data.slice(0, 10),
  inputScope: "selector only; full input in source",
  decision: step.policyPreview.decision,
  source,
});
const manifest = {
  schemaVersion: 2,
  generatedAt: "2026-12-16",
  chainId: 688689,
  book,
  token,
  bookCodeHash: "0x5874fd8ce0eb318244da2b9097dfaa65d1e4d821e0ec83f5a9026f3052d79083",
  tokenCodeHash: "0x9776b6b50a9f524d97ea6cc7da0a14d00ea0d68669717794cebf10b851a6eb07",
  codeHashSource: "evidence/measure-2026-12-10T09-03-54-703Z.json",
  recordedAt: "2026-12-16",
  scope: "Recorded fixture; live status requires a fresh chain read",
  attempts,
  liveAttempts: e2eAttempts,
  measurements,
  boundary: [
    boundaryAttempt("challenge-01-c-spoof", "C spoofs payerData", challenge01.cSpoofAttempt,
      "sdk/test/fixtures/challenge-01-isolation.json"),
    boundaryAttempt("challenge-01-a-tamper", "A sends non-zero value", challenge01.aTamperAttempt,
      "sdk/test/fixtures/challenge-01-isolation.json"),
    boundaryAttempt("challenge-02-app-revert", "approved app revert", boundary.aRevertStep,
      "sdk/test/fixtures/challenge-02-ledger-forensics.json"),
    boundaryAttempt("b-control", "B control", control, "sdk/test/fixtures/b-control.json"),
  ],
  unbroadcast: [{
    id: "preflight-unactivated-sender",
    action: "preflight (not broadcast)",
    input: `from ${liveBoundary.preflight.input.from}, to ${liveBoundary.preflight.input.to}, data ${liveBoundary.preflight.input.data}, value ${liveBoundary.preflight.input.value}`,
    block: "read at run time, 2026-12-15T12:43Z",
    decision: `${liveBoundary.preflight.decision}: ${liveBoundary.preflight.reasons.map((reason) => reason.split(":")[0]).join(", ")}`,
    broadcast: "not broadcast",
  }],
  unbroadcastEvidence: "1 recorded (evidence/boundary-2026-12-15T12-43-47-657Z.json)",
};
writeFileSync("public/attempts.json", `${JSON.stringify(manifest, null, 2)}\n`);
