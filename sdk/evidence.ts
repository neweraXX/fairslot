import { decodeEventLog, keccak256, type Address, type Hex } from "viem";
import bookAbi from "./abi/FairSlotBook.json" with { type: "json" };
import tokenAbi from "./abi/FairSlotToken.json" with { type: "json" };
import { classifyTx, type Classification, type ClassificationResult } from "./classify.js";
import { JsonRpcClient } from "./rpc.js";

export interface EvidenceContext {
  owner: Address;
  token: Address;
  book: Address;
  expectedAction: {
    eventName: "Booked" | "CustomerCancelled" | "ShopCancelled" | "Settled" | "Rated" | "Withdrawn";
    owner?: Address;
    bookingId?: Hex;
    amount?: bigint;
    shop?: Address;
    transferFrom?: Address;
    transferTo?: Address;
    transferAmount?: bigint;
  };
  expectedBookCodeHash: Hex;
  expectedTokenCodeHash: Hex;
  remainingBudgetBefore?: bigint;
  remainingBudgetAfter?: bigint;
  sponsorApproved?: boolean;
}

export interface TxEvidence {
  hash: Hex; blockNumber: string | null; blockHash: Hex | null; transactionIndex: number | null;
  chainId: number | null; txType: string | null; type?: string; status: number | null; from: Address | null; to: Address | null;
  payer: Address | null; payerField: string | null; gasUsed: string | null; gasLimit: string | null;
  effectiveGasPrice: string | null; feeWei: string | null; reservationUpperBoundWei: string | null;
  quotaReservedWei?: string | null;
  ownerBalanceBefore: string | null; ownerBalanceAfter: string | null;
  ownerTokenBalanceBefore: string | null; ownerTokenBalanceAfter: string | null;
  senderBalanceBefore: string | null; senderBalanceAfter: string | null;
  balanceScope: "whole_block"; snapshotErrors: string[];
  bookCodeHash: Hex | null; tokenCodeHash: Hex | null; codeHash: Hex | null;
  validity: "VALID" | "INVALID" | "UNKNOWN"; validityReasons: string[];
  eventStatus: "MATCHED" | "INVALID" | "UNKNOWN"; eventErrors: string[];
  events: Array<{ address: Address; name: string; args: Record<string, unknown> }> | null;
  outcome: ClassificationResult["outcome"]; feeAttribution: ClassificationResult["feeAttribution"];
  attributionLabel?: string; classifier: Classification; classifierReason: string; preflight?: unknown;
}

interface RpcTransaction {
  hash: Hex; blockNumber: Hex | null; blockHash: Hex | null; transactionIndex?: Hex | null;
  type: Hex; chainId?: Hex; from: Address; to: Address | null; payer?: Address;
  gas: Hex; maxFeePerGas?: Hex; gasPrice?: Hex; maxPriorityFeePerGas?: Hex;
}
interface RpcLog { address: Address; topics: Hex[]; data: Hex; logIndex?: Hex }
interface RpcReceipt {
  transactionHash: Hex; blockNumber: Hex; blockHash: Hex; status: Hex; gasUsed: Hex;
  effectiveGasPrice?: Hex; logs?: RpcLog[];
}
interface RpcBlock { hash: Hex; timestamp: Hex; transactions: Array<RpcTransaction | Hex> }

const nullEvidence = (hash: Hex, preflight?: unknown): TxEvidence => ({
  hash, blockNumber: null, blockHash: null, transactionIndex: null, chainId: null,
  txType: null, status: null, from: null, to: null,
  payer: null, payerField: null, gasUsed: null, gasLimit: null, effectiveGasPrice: null,
  feeWei: null, reservationUpperBoundWei: null, ownerBalanceBefore: null, ownerBalanceAfter: null,
  ownerTokenBalanceBefore: null, ownerTokenBalanceAfter: null, senderBalanceBefore: null,
  senderBalanceAfter: null, balanceScope: "whole_block", snapshotErrors: ["transaction or receipt unavailable"],
  bookCodeHash: null, tokenCodeHash: null, codeHash: null, validity: "UNKNOWN",
  validityReasons: ["transaction or receipt unavailable"], eventStatus: "UNKNOWN",
  eventErrors: ["receipt logs unavailable"], events: null, outcome: "UNKNOWN",
  feeAttribution: "UNKNOWN", classifier: "UNKNOWN", classifierReason: "Transaction evidence is incomplete.",
  ...(preflight === undefined ? {} : { preflight }),
});

function isContext(value: unknown): value is EvidenceContext {
  return !!value && typeof value === "object" && "owner" in value && "book" in value && "token" in value;
}
function quantity(value: bigint): Hex { return `0x${value.toString(16)}`; }
function addressWord(address: Address): string { return address.slice(2).toLowerCase().padStart(64, "0"); }
async function readBalance(rpc: JsonRpcClient, method: string, params: unknown[]): Promise<bigint> {
  return BigInt(await rpc.call<Hex>(method, params));
}
async function readTokenBalance(rpc: JsonRpcClient, token: Address, owner: Address, block: Hex): Promise<bigint> {
  const data = `0x70a08231${addressWord(owner)}` as Hex;
  return BigInt(await rpc.call<Hex>("eth_call", [{ to: token, data }, block]));
}
function decodeLogs(receipt: RpcReceipt, context: EvidenceContext): TxEvidence["events"] {
  if (!receipt.logs) return null;
  const decoded: NonNullable<TxEvidence["events"]> = [];
  for (const log of receipt.logs) {
    try {
      if (log.address.toLowerCase() === context.book.toLowerCase()) {
        const parsed = decodeEventLog({ abi: bookAbi as never, data: log.data, topics: log.topics as never, strict: false } as never) as { eventName?: string; args?: unknown };
        if (parsed.eventName) decoded.push({ address: log.address, name: parsed.eventName, args: (parsed.args ?? {}) as Record<string, unknown> });
      } else if (log.address.toLowerCase() === context.token.toLowerCase()) {
        const parsed = decodeEventLog({ abi: tokenAbi as never, data: log.data, topics: log.topics as never, strict: false } as never) as { eventName?: string; args?: unknown };
        if (parsed.eventName) decoded.push({ address: log.address, name: parsed.eventName, args: (parsed.args ?? {}) as Record<string, unknown> });
      }
    } catch { /* Ignore unrelated or malformed logs; expected event checks report missing evidence. */ }
  }
  return decoded;
}
function compareEvents(events: TxEvidence["events"], context: EvidenceContext): string[] {
  if (!events) return ["receipt logs unavailable"];
  const expected = context.expectedAction;
  const errors: string[] = [];
  if (expected.eventName) {
    const event = events.find((item) => item.name === expected.eventName);
    if (!event) errors.push(`missing expected ${expected.eventName} event from configured Book`);
    else {
      const args = event.args;
      if (expected.owner && String(args.owner).toLowerCase() !== expected.owner.toLowerCase()) errors.push("event owner mismatch");
      if (expected.bookingId && String(args.bookingId).toLowerCase() !== expected.bookingId.toLowerCase()) errors.push("event bookingId mismatch");
      if (expected.shop && String(args.shop).toLowerCase() !== expected.shop.toLowerCase()) errors.push("event shop mismatch");
      if (expected.amount !== undefined) {
        const value = expected.eventName === "Settled" ? BigInt(String(args.shopAmount ?? -1)) + BigInt(String(args.fee ?? -1)) : BigInt(String(args.amount ?? args.deposit ?? -1));
        if (value !== expected.amount) errors.push("event amount mismatch");
      }
    }
  }
  const transferExpected = expected.transferAmount !== undefined || expected.transferFrom !== undefined || expected.transferTo !== undefined;
  if (transferExpected) {
    const transfer = events.find((item) => item.name === "Transfer");
    if (!transfer) errors.push("missing expected Transfer event from configured Token");
    else {
      if (expected.transferFrom && String(transfer.args.from).toLowerCase() !== expected.transferFrom.toLowerCase()) errors.push("Transfer from mismatch");
      if (expected.transferTo && String(transfer.args.to).toLowerCase() !== expected.transferTo.toLowerCase()) errors.push("Transfer to mismatch");
      if (expected.transferAmount !== undefined && BigInt(String(transfer.args.value)) !== expected.transferAmount) errors.push("Transfer amount mismatch");
    }
  }
  return errors;
}

export async function buildEvidence(rpc: JsonRpcClient, requestedHash: Hex, contextOrPreflight?: EvidenceContext | unknown, legacyContext?: EvidenceContext): Promise<TxEvidence> {
  const context = isContext(contextOrPreflight) ? contextOrPreflight : legacyContext;
  const preflight = context === contextOrPreflight ? undefined : contextOrPreflight;
  const [transaction, receipt] = await Promise.all([
    rpc.call<RpcTransaction | null>("eth_getTransactionByHash", [requestedHash]),
    rpc.call<RpcReceipt | null>("eth_getTransactionReceipt", [requestedHash]),
  ]);
  if (!transaction || !receipt || !transaction.blockNumber || !transaction.blockHash || !transaction.hash || !receipt.transactionHash || !receipt.blockHash || !receipt.blockNumber) return nullEvidence(requestedHash, preflight);

  const blockNumber = BigInt(receipt.blockNumber);
  const blockTag = quantity(blockNumber);
  const beforeTag = quantity(blockNumber > 0n ? blockNumber - 1n : 0n);
  const reasons: string[] = [];
  const snapshotErrors: string[] = [];
  let canonicalBlock: RpcBlock | null = null;
  let chainId: number | null = null;
  try { canonicalBlock = await rpc.call<RpcBlock | null>("eth_getBlockByNumber", [blockTag, true]); } catch { reasons.push("canonical block unavailable"); }
  try { chainId = Number(BigInt(await rpc.call<Hex>("eth_chainId"))); } catch { reasons.push("chain id unavailable"); }

  const owner = context?.owner;
  const token = context?.token;
  const balances: { ownerBefore: bigint | null; ownerAfter: bigint | null; tokenBefore: bigint | null; tokenAfter: bigint | null; senderBefore: bigint | null; senderAfter: bigint | null } = {
    ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null, senderBefore: null, senderAfter: null,
  };
  const snapshots: Array<[string, () => Promise<bigint>, (value: bigint) => void]> = [];
  if (owner) {
    snapshots.push(["owner PROS N-1", () => readBalance(rpc, "eth_getBalance", [owner, beforeTag]), (value) => { balances.ownerBefore = value; }]);
    snapshots.push(["owner PROS N", () => readBalance(rpc, "eth_getBalance", [owner, blockTag]), (value) => { balances.ownerAfter = value; }]);
  } else {
    snapshots.push(["sender PROS N-1", () => readBalance(rpc, "eth_getBalance", [transaction.from, beforeTag]), (value) => { balances.senderBefore = value; }]);
    snapshots.push(["sender PROS N", () => readBalance(rpc, "eth_getBalance", [transaction.from, blockTag]), (value) => { balances.senderAfter = value; }]);
  }
  if (owner && owner.toLowerCase() !== transaction.from.toLowerCase()) {
    snapshots.push(["sender PROS N-1", () => readBalance(rpc, "eth_getBalance", [transaction.from, beforeTag]), (value) => { balances.senderBefore = value; }]);
    snapshots.push(["sender PROS N", () => readBalance(rpc, "eth_getBalance", [transaction.from, blockTag]), (value) => { balances.senderAfter = value; }]);
  }
  if (owner && token) {
    snapshots.push(["owner sUSD N-1", () => readTokenBalance(rpc, token, owner, beforeTag), (value) => { balances.tokenBefore = value; }]);
    snapshots.push(["owner sUSD N", () => readTokenBalance(rpc, token, owner, blockTag), (value) => { balances.tokenAfter = value; }]);
  } else snapshotErrors.push("EvidenceContext owner/token missing; owner sUSD snapshots unavailable");
  await Promise.all(snapshots.map(async ([label, read, save]) => { try { save(await read()); } catch (error) { snapshotErrors.push(`${label} unavailable: ${error instanceof Error ? error.message : "unknown RPC error"}`); } }));
  if (owner?.toLowerCase() === transaction.from.toLowerCase()) {
    balances.senderBefore = balances.ownerBefore;
    balances.senderAfter = balances.ownerAfter;
  }

  let senderNonceBefore: bigint | undefined;
  let senderNonceAfter: bigint | undefined;
  try {
    [senderNonceBefore, senderNonceAfter] = await Promise.all([
      readBalance(rpc, "eth_getTransactionCount", [transaction.from, beforeTag]),
      readBalance(rpc, "eth_getTransactionCount", [transaction.from, blockTag]),
    ]);
  } catch (error) {
    snapshotErrors.push(`sender nonce N-1/N unavailable: ${error instanceof Error ? error.message : "unknown RPC error"}`);
  }
  const otherTransactionsToSender = canonicalBlock?.transactions.some((item) => {
    if (typeof item === "string") return false;
    return item.hash.toLowerCase() !== transaction.hash.toLowerCase() &&
      item.to?.toLowerCase() === transaction.from.toLowerCase();
  }) ?? true;

  let bookCodeHash: Hex | null = null, tokenCodeHash: Hex | null = null, targetCodeHash: Hex | null = null;
  if (context) {
    try { bookCodeHash = keccak256(await rpc.call<Hex>("eth_getCode", [context.book, blockTag])); } catch { reasons.push("Book code hash unavailable"); }
    try { tokenCodeHash = keccak256(await rpc.call<Hex>("eth_getCode", [context.token, blockTag])); } catch { reasons.push("Token code hash unavailable"); }
  } else if (transaction.to) {
    try { targetCodeHash = keccak256(await rpc.call<Hex>("eth_getCode", [transaction.to, blockTag])); } catch { /* Legacy evidence may lack code state. */ }
  }

  if (requestedHash.toLowerCase() !== transaction.hash.toLowerCase()) reasons.push("requested hash does not match transaction hash");
  if (transaction.hash.toLowerCase() !== receipt.transactionHash.toLowerCase()) reasons.push("transaction hash does not match receipt transactionHash");
  if (transaction.blockHash?.toLowerCase() !== receipt.blockHash.toLowerCase()) reasons.push("transaction blockHash does not match receipt blockHash");
  if (!canonicalBlock?.hash) reasons.push("canonical block hash could not be checked");
  else if (canonicalBlock.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) reasons.push("receipt block is no longer canonical");
  if (chainId !== null && chainId !== 688689) reasons.push(`chainId mismatch: expected 688689, got ${chainId}`);
  if (!transaction.chainId) reasons.push("transaction chainId unavailable");
  else if (BigInt(transaction.chainId) !== 688689n) reasons.push(`transaction chainId mismatch: expected 688689, got ${BigInt(transaction.chainId)}`);
  if (context && !bookCodeHash) reasons.push("Book codeHash unavailable");
  else if (context && bookCodeHash!.toLowerCase() !== context.expectedBookCodeHash.toLowerCase()) reasons.push("Book codeHash mismatch");
  if (context && !tokenCodeHash) reasons.push("Token codeHash unavailable");
  else if (context && tokenCodeHash!.toLowerCase() !== context.expectedTokenCodeHash.toLowerCase()) reasons.push("Token codeHash mismatch");

  const events = context ? decodeLogs(receipt, context) : null;
  const eventErrors = context ? compareEvents(events, context) : ["event context unavailable"];
  const validityReasons = [...reasons, ...(context ? eventErrors : [])];
  const status = Number(BigInt(receipt.status));
  const gasUsed = BigInt(receipt.gasUsed);
  const price = receipt.effectiveGasPrice ?? transaction.gasPrice;
  const fee = price ? gasUsed * BigInt(price) : null;
  const maxFee = transaction.maxFeePerGas ? BigInt(transaction.maxFeePerGas) : null;
  const reservation = transaction.payer && maxFee !== null ? BigInt(transaction.gas) * maxFee : null;
  const result = classifyTx({
    receiptStatus: status, txType: transaction.type, payer: transaction.payer ?? null,
    // Needed to decide who paid by numbers (§6b.3): K debited exactly the fee ⇒ declined.
    gasUsed, ...(price ? { effectiveGasPrice: BigInt(price) } : {}),
    ...(balances.senderBefore === null ? {} : { senderBalanceBefore: balances.senderBefore }),
    ...(balances.senderAfter === null ? {} : { senderBalanceAfter: balances.senderAfter }),
    ...(context?.sponsorApproved === undefined ? {} : { sponsorApproved: context.sponsorApproved }),
    ...(context?.remainingBudgetBefore === undefined ? {} : { remainingBudgetBefore: context.remainingBudgetBefore }),
    ...(context?.remainingBudgetAfter === undefined ? {} : { remainingBudgetAfter: context.remainingBudgetAfter }),
    gasLimit: BigInt(transaction.gas), ...(maxFee === null ? {} : { maxFeePerGas: maxFee }),
    ...(senderNonceBefore === undefined ? {} : { senderNonceBefore }),
    ...(senderNonceAfter === undefined ? {} : { senderNonceAfter }),
    otherTransactionsToSender,
  });
  const hasContext = !!context;
  const invalidReason = validityReasons.some((reason) => /mismatch|does not match|no longer canonical/i.test(reason)) ||
    (hasContext && eventErrors.some((reason) => reason !== "receipt logs unavailable"));
  const validity = invalidReason ? "INVALID" : !hasContext || validityReasons.length > 0 || chainId === null || snapshotErrors.length > 0 ? "UNKNOWN" : "VALID";

  return {
    hash: requestedHash, blockNumber: blockNumber.toString(), blockHash: receipt.blockHash,
    transactionIndex: transaction.transactionIndex ? Number(BigInt(transaction.transactionIndex)) : canonicalBlock?.transactions.findIndex((item) => typeof item !== "string" && item.hash.toLowerCase() === transaction.hash.toLowerCase()) ?? null,
    chainId, txType: transaction.type, type: transaction.type, status, from: transaction.from, to: transaction.to,
    payer: transaction.payer ?? null, payerField: transaction.payer ? "designated sponsor (tx field)" : null,
    gasUsed: gasUsed.toString(), gasLimit: BigInt(transaction.gas).toString(),
    effectiveGasPrice: price ? BigInt(price).toString() : null, feeWei: fee?.toString() ?? null,
    reservationUpperBoundWei: reservation?.toString() ?? null,
    quotaReservedWei: reservation?.toString() ?? null,
    ownerBalanceBefore: balances.ownerBefore?.toString() ?? null, ownerBalanceAfter: balances.ownerAfter?.toString() ?? null,
    ownerTokenBalanceBefore: balances.tokenBefore?.toString() ?? null, ownerTokenBalanceAfter: balances.tokenAfter?.toString() ?? null,
    senderBalanceBefore: balances.senderBefore?.toString() ?? null, senderBalanceAfter: balances.senderAfter?.toString() ?? null,
    balanceScope: "whole_block", snapshotErrors,
    bookCodeHash, tokenCodeHash, codeHash: context ? transaction.to?.toLowerCase() === context.book.toLowerCase() ? bookCodeHash : transaction.to?.toLowerCase() === context.token.toLowerCase() ? tokenCodeHash : null : targetCodeHash,
    validity, validityReasons, eventStatus: eventErrors.length ? (events ? "INVALID" : "UNKNOWN") : "MATCHED",
    eventErrors, events, outcome: result.outcome, feeAttribution: result.feeAttribution,
    ...(result.attributionLabel ? { attributionLabel: result.attributionLabel } : {}),
    classifier: result.classification, classifierReason: result.reason,
    ...(preflight === undefined ? {} : { preflight }),
  };
}

export function makeEvidence(values: Pick<TxEvidence, "hash" | "blockNumber" | "blockHash" | "status" | "from" | "to" | "payer" | "gasUsed" | "gasLimit" | "effectiveGasPrice"> & Partial<TxEvidence> & { maxFeePerGas?: bigint; type?: string }): TxEvidence {
  const feeWei = values.gasUsed === null || values.effectiveGasPrice === null ? null : (BigInt(values.gasUsed) * BigInt(values.effectiveGasPrice)).toString();
  const reserved = values.payer && values.gasLimit && values.maxFeePerGas !== undefined ? (BigInt(values.gasLimit) * values.maxFeePerGas).toString() : null;
  const { maxFeePerGas: _maxFee, ...base } = values;
  return {
    ...nullEvidence(values.hash), ...base,
    txType: values.txType ?? values.type ?? null,
    feeWei, reservationUpperBoundWei: reserved, quotaReservedWei: reserved,
    balanceScope: values.balanceScope ?? "whole_block",
    snapshotErrors: values.snapshotErrors ?? [], validity: values.validity ?? "UNKNOWN",
    validityReasons: values.validityReasons ?? [], eventStatus: values.eventStatus ?? "UNKNOWN",
    eventErrors: values.eventErrors ?? [], events: values.events ?? null,
    outcome: values.outcome ?? "UNKNOWN", feeAttribution: values.feeAttribution ?? "UNKNOWN",
    classifier: values.classifier ?? "UNKNOWN",
    classifierReason: values.classifierReason ?? "Evidence constructed without classifier details.",
  };
}
