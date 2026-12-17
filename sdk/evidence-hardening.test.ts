import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from "viem";
import { buildEvidence, type EvidenceContext } from "./evidence.js";
import { JsonRpcClient } from "./rpc.js";

const hash = `0x${"aa".repeat(32)}` as Hex;
const blockHash = `0x${"bb".repeat(32)}` as Hex;
const owner = "0x0000000000000000000000000000000000000001" as Address;
const shop = "0x0000000000000000000000000000000000000002" as Address;
const book = "0x0000000000000000000000000000000000000003" as Address;
const token = "0x0000000000000000000000000000000000000004" as Address;
const bookingId = `0x${"33".repeat(32)}` as Hex;
const resourceId = `0x${"44".repeat(32)}` as Hex;
const bookCode = "0x6001600055" as Hex;
const tokenCode = "0x6002600055" as Hex;
const word = (value: string) => value.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const eventTopic = keccak256(toBytes("Booked(bytes32,address,address,bytes32,uint64,uint64,uint256,uint16,address)"));
const transferTopic = keccak256(toBytes("Transfer(address,address,uint256)"));
const ratedTopic = keccak256(toBytes("Rated(bytes32,address,address,uint8,bytes32,bool)"));
const commentHash = keccak256(toBytes("café 🌟"));

function ratedLog(stars = 5, cancelled = false) {
  return { address: book,
    topics: [ratedTopic, bookingId, `0x${word(shop)}` as Hex, `0x${word(owner)}` as Hex],
    data: encodeAbiParameters([{ type: "uint8" }, { type: "bytes32" }, { type: "bool" }],
      [stars, commentHash, cancelled]) };
}

function bookedLog(emitAddress = book, eventOwner = owner, eventBookingId = bookingId, deposit = 5_000_000n) {
  return { address: emitAddress, topics: [eventTopic, eventBookingId, `0x${word(eventOwner)}` as Hex, `0x${word(shop)}` as Hex], data: encodeAbiParameters([
    { type: "bytes32" }, { type: "uint64" }, { type: "uint64" }, { type: "uint256" }, { type: "uint16" }, { type: "address" },
  ], [resourceId, 1_800_000_000n, 1_800_001_800n, deposit, 125, shop]) };
}
function transferLog(emitAddress = token) {
  return { address: emitAddress, topics: [transferTopic, `0x${word(owner)}` as Hex, `0x${word(book)}` as Hex], data: encodeAbiParameters([{ type: "uint256" }], [5_000_000n]) };
}
const context: EvidenceContext = {
  owner, book, token, expectedBookCodeHash: keccak256(bookCode), expectedTokenCodeHash: keccak256(tokenCode),
  expectedAction: { eventName: "Booked", owner, bookingId, amount: 5_000_000n, transferFrom: owner, transferTo: book, transferAmount: 5_000_000n },
};

function mock(overrides: { txHash?: Hex; txBlockHash?: Hex; receiptHash?: Hex; receiptBlockHash?: Hex; canonicalHash?: Hex; blockTimestamp?: Hex | null; chainId?: Hex; bookCode?: Hex; tokenCode?: Hex; logs?: Array<{ address: Address; topics: Hex[]; data: Hex }>; omitLogs?: boolean; snapshotFail?: boolean; beforeBalance?: Hex; afterBalance?: Hex; nonceBefore?: Hex; nonceAfter?: Hex; receiptStatus?: Hex } = {}) {
  const fetcher: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
    const txHash = overrides.txHash ?? hash;
    let result: unknown;
    switch (request.method) {
      case "eth_getTransactionByHash": result = { hash: txHash, blockNumber: "0x10", blockHash: overrides.txBlockHash ?? blockHash, transactionIndex: "0x2", type: "0x53", chainId: "0xa8231", from: owner, to: book, payer: shop, gas: "0x5208", maxFeePerGas: "0x3b9aca00" }; break;
      case "eth_getTransactionReceipt": result = { transactionHash: overrides.receiptHash ?? hash, blockNumber: "0x10", blockHash: overrides.receiptBlockHash ?? blockHash, status: overrides.receiptStatus ?? "0x1", gasUsed: "0x5208", effectiveGasPrice: "0x3b9aca00", ...(overrides.omitLogs ? {} : { logs: overrides.logs ?? [bookedLog(), transferLog()] }) }; break;
      case "eth_getBlockByNumber": result = { hash: overrides.canonicalHash ?? blockHash,
        timestamp: overrides.blockTimestamp === undefined ? "0x70000000" : overrides.blockTimestamp,
        transactions: [{ hash, from: owner, to: book }] }; break;
      case "eth_chainId": result = overrides.chainId ?? "0xa8231"; break;
      case "eth_getBalance": result = request.params[1] === "0xf" ? (overrides.beforeBalance ?? "0x100") : (overrides.afterBalance ?? "0x100"); break;
      case "eth_getTransactionCount": result = request.params[1] === "0xf" ? (overrides.nonceBefore ?? "0x1") : (overrides.nonceAfter ?? "0x1"); break;
      case "eth_call": result = "0x4c4b40"; break;
      case "eth_getCode": result = request.params[0] === book ? (overrides.bookCode ?? bookCode) : (overrides.tokenCode ?? tokenCode); break;
      default: throw new Error(`Unexpected mock RPC method: ${request.method}`);
    }
    if (overrides.snapshotFail && (request.method === "eth_getBalance" || request.method === "eth_call")) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "archive state unavailable" } }));
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
  };
  return new JsonRpcClient("mock:", 100, 0, fetcher);
}

test("validates canonical transaction hashes and Book/Token event evidence", async () => {
  const evidence = await buildEvidence(mock(), hash, context);
  assert.equal(evidence.validity, "VALID");
  assert.equal(evidence.eventStatus, "MATCHED");
  assert.equal(evidence.transactionIndex, 2);
  assert.equal(evidence.reservationUpperBoundWei, (21_000n * 1_000_000_000n).toString());
  assert.equal(evidence.payerField, "designated sponsor (tx field)");
  assert.equal(evidence.blockTimestamp, BigInt("0x70000000").toString());
});
test("block time failure does not invalidate matching receipt and event", async () => {
  const evidence = await buildEvidence(mock({ blockTimestamp: null }), hash, context);
  assert.equal(evidence.blockTimestamp, null);
  assert.equal(evidence.validity, "VALID");
});
test("matches every Rated field and invalidates a wrong expected value", async () => {
  const ratedContext: EvidenceContext = { ...context,
    expectedAction: { eventName: "Rated", bookingId, owner, shop,
      stars: 5, commentHash, shopCancelled: false } };
  const rpc = mock({ logs: [ratedLog()] });
  const matched = await buildEvidence(rpc, hash, ratedContext);
  assert.equal(matched.eventStatus, "MATCHED");
  for (const [field, value] of Object.entries({ stars: 4,
    commentHash: `0x${"00".repeat(32)}` as Hex, shopCancelled: true })) {
    const changed = { ...ratedContext, expectedAction: {
      ...ratedContext.expectedAction, [field]: value } };
    const evidence = await buildEvidence(rpc, hash, changed);
    assert.equal(evidence.eventStatus, "INVALID");
    assert.ok(evidence.eventErrors.some((error) => error.includes(field)));
  }
});
test("evidence classifies a sponsor decline when K lost exactly gasUsed × effectiveGasPrice", async () => {
  const evidence = await buildEvidence(mock({ receiptStatus: "0x0", beforeBalance: "0x1319718a5100", afterBalance: "0x100", nonceBefore: "0x1", nonceAfter: "0x2" }), hash, context);
  assert.equal(evidence.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.equal(evidence.classifier, "SPONSOR_DECLINED");
  assert.match(evidence.attributionLabel!, /internal transfers cannot be excluded/);
});
test("evidence keeps an unexplained K delta as UNKNOWN even when K is isolated", async () => {
  const evidence = await buildEvidence(mock({ receiptStatus: "0x0", beforeBalance: "0x200", afterBalance: "0x100", nonceBefore: "0x1", nonceAfter: "0x2" }), hash, context);
  assert.equal(evidence.feeAttribution, "INFERRED_FROM_BALANCE");
  assert.equal(evidence.classifier, "UNKNOWN");
});
test("evidence records matching remaining-budget reservation as SPONSOR_RESERVED", async () => {
  const reservedContext = { ...context, sponsorApproved: true, remainingBudgetBefore: 40_000_000_000_000n, remainingBudgetAfter: 19_000_000_000_000n };
  const evidence = await buildEvidence(mock({ receiptStatus: "0x0" }), hash, reservedContext);
  assert.equal(evidence.feeAttribution, "SPONSOR_RESERVED");
  assert.equal(evidence.classifier, "APPROVED_APP_REVERT");
  assert.match(evidence.attributionLabel!, /not an actual fee debit/);
});
test("marks INVALID when the requested hash differs from transaction hash", async () => {
  const evidence = await buildEvidence(mock(), `0x${"55".repeat(32)}` as Hex, context);
  assert.equal(evidence.validity, "INVALID");
  assert.match(evidence.validityReasons.join(" "), /requested hash/);
});
test("marks INVALID when transaction hash differs from receipt hash", async () => {
  const evidence = await buildEvidence(mock({ receiptHash: `0x${"66".repeat(32)}` as Hex }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("receipt transactionHash")));
});
test("marks INVALID when transaction and receipt block hashes disagree", async () => {
  const evidence = await buildEvidence(mock({ txBlockHash: `0x${"77".repeat(32)}` as Hex }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("transaction blockHash")));
});
test("marks INVALID when receipt block is no longer canonical", async () => {
  const evidence = await buildEvidence(mock({ canonicalHash: `0x${"88".repeat(32)}` as Hex }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("no longer canonical")));
  assert.equal(evidence.blockTimestamp, null);
});
test("marks INVALID when RPC reports the wrong chain", async () => {
  const evidence = await buildEvidence(mock({ chainId: "0x1" }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("chainId mismatch")));
});
test("marks INVALID when the configured Book runtime code hash changes", async () => {
  const evidence = await buildEvidence(mock({ bookCode: "0x6003" }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("Book codeHash mismatch")));
});
test("marks INVALID when the configured Token runtime code hash changes", async () => {
  const evidence = await buildEvidence(mock({ tokenCode: "0x6004" }), hash, context);
  assert.ok(evidence.validityReasons.some((reason) => reason.includes("Token codeHash mismatch")));
});
test("rejects Book events emitted by an unconfigured address", async () => {
  const evidence = await buildEvidence(mock({ logs: [bookedLog("0x0000000000000000000000000000000000000099" as Address), transferLog()] }), hash, context);
  assert.equal(evidence.eventStatus, "INVALID");
  assert.match(evidence.eventErrors.join(" "), /missing expected Booked/);
});
test("rejects a Booked event whose owner does not match the requested owner", async () => {
  const evidence = await buildEvidence(mock({ logs: [bookedLog(book, shop), transferLog()] }), hash, context);
  assert.ok(evidence.eventErrors.includes("event owner mismatch"));
});
test("rejects a Booked event whose booking id does not match expected action", async () => {
  const evidence = await buildEvidence(mock({ logs: [bookedLog(book, owner, `0x${"22".repeat(32)}` as Hex), transferLog()] }), hash, context);
  assert.ok(evidence.eventErrors.includes("event bookingId mismatch"));
});
test("rejects a Booked event with a different deposit amount", async () => {
  const evidence = await buildEvidence(mock({ logs: [bookedLog(book, owner, bookingId, 4_000_000n), transferLog()] }), hash, context);
  assert.ok(evidence.eventErrors.includes("event amount mismatch"));
});
test("returns UNKNOWN when the receipt omits log data", async () => {
  const evidence = await buildEvidence(mock({ omitLogs: true }), hash, context);
  assert.equal(evidence.events, null);
  assert.equal(evidence.eventStatus, "UNKNOWN");
  assert.equal(evidence.validity, "UNKNOWN");
});
test("rejects a Transfer emitted by an address other than configured Token", async () => {
  const evidence = await buildEvidence(mock({ logs: [bookedLog(), transferLog("0x0000000000000000000000000000000000000099" as Address)] }), hash, context);
  assert.ok(evidence.eventErrors.some((reason) => reason.includes("missing expected Transfer")));
  assert.equal(evidence.validity, "INVALID");
});
test("reports missing historical snapshots as null with explicit errors", async () => {
  const evidence = await buildEvidence(mock({ snapshotFail: true }), hash, context);
  assert.equal(evidence.ownerBalanceBefore, null);
  assert.equal(evidence.ownerTokenBalanceBefore, null);
  assert.ok(evidence.snapshotErrors.some((error) => error.includes("owner PROS N-1 unavailable")));
});
