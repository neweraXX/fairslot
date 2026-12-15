import { readFileSync, writeFileSync } from "node:fs";
import { keccak256 } from "viem";

const fixture = JSON.parse(readFileSync("../sdk/test/fixtures/atlantic-0x53-txs.json", "utf8"));
const smoke = JSON.parse(readFileSync("../sdk/test/fixtures/app-smoke-1.json", "utf8"));
const boundary = JSON.parse(readFileSync("../sdk/test/fixtures/challenge-02-ledger-forensics.json", "utf8"));
const control = JSON.parse(readFileSync("../sdk/test/fixtures/b-control.json", "utf8"));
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
const boundaryAttempt = (id, action, step, source) => ({
  id, action, hash: step.broadcastHash,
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
  chainId: 688689,
  book,
  token,
  bookCodeHash: "0x5874fd8ce0eb318244da2b9097dfaa65d1e4d821e0ec83f5a9026f3052d79083",
  tokenCodeHash: "0x9776b6b50a9f524d97ea6cc7da0a14d00ea0d68669717794cebf10b851a6eb07",
  codeHashSource: "evidence/measure-2026-12-10T09-03-54-703Z.json",
  recordedAt: "2026-12-10",
  scope: "Recorded fixture; live status requires a fresh chain read",
  attempts,
  boundary: [
    boundaryAttempt("challenge-02-app-revert", "approved app revert", boundary.aRevertStep,
      "sdk/test/fixtures/challenge-02-ledger-forensics.json"),
    boundaryAttempt("b-control", "B control", control, "sdk/test/fixtures/b-control.json"),
  ],
  unbroadcast: [],
  unbroadcastEvidence: "not recorded",
};
writeFileSync("public/attempts.json", `${JSON.stringify(manifest, null, 2)}\n`);
