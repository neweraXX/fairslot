import { classifyTx } from "@sdk/classify";
import { publicClient, rpc } from "./chain";
import { config } from "../config";
import { keccak256, type Address, type Hex } from "viem";

export interface Attempt {
  id: string;
  action: string;
  hash: Hex;
  blockNumber: number;
  blockHash: Hex;
  expectedStatus: number;
  expectedEventTopic: Hex | null;
  expectedEventDataHash: Hex | null;
  expectedEventTopics: Hex[] | null;
  expectedTransferTopic: Hex | null;
  expectedTransferDataHash: Hex | null;
  expectedTransferTopics: Hex[] | null;
  bookingId: Hex | null;
  owner: Address;
  sender: Address;
  payer: Address | null;
  ownerProsBefore: string;
  ownerProsAfter: string;
  input: Hex;
  source: string;
  rawSource: string;
}

export interface MeasurementSummary {
  scenario: "cold" | "warm";
  date: string;
  sponsor: string;
  n: number;
  failures: number;
  customerProsWei: string;
  selfPayCustomerProsWei: string;
  systemFeeMedianWei: string;
  selfPaySystemFeeMedianWei: string;
  reservationMedianWei: string;
  sourceFile: string;
}

export interface AttemptsManifest {
  schemaVersion: number;
  generatedAt: string;
  chainId: number;
  book: Address;
  token: Address;
  bookCodeHash: Hex;
  tokenCodeHash: Hex;
  attempts: Attempt[];
  liveAttempts: Attempt[];
  measurements: MeasurementSummary[];
  boundary: BoundaryAttempt[];
  unbroadcast: Array<{
    id: string;
    action: string;
    input: string;
    block: string;
    decision: string;
    broadcast: string;
  }>;
  unbroadcastEvidence: string;
}

export interface BoundaryAttempt {
  id: string;
  action: string;
  hash: Hex;
  blockNumber: number;
  expectedStatus: number;
  sender: Address;
  payer: Address;
  type: string;
  inputSelector: Hex;
  inputScope: string;
  decision: string;
  source: string;
}

export interface Replay {
  validity: "VALID" | "INVALID" | "UNKNOWN";
  classifier: string;
  status: string;
  feeWei: string | null;
  ownerBefore: string | null;
  ownerAfter: string | null;
  tokenBefore: string | null;
  tokenAfter: string | null;
  reason: string;
  syncedBlock?: number;
}

export async function loadAttempts(): Promise<AttemptsManifest> {
  const response = await fetch(`${import.meta.env.BASE_URL}attempts.json`);
  if (!response.ok) throw new Error(`Manifest HTTP ${response.status}`);
  return response.json() as Promise<AttemptsManifest>;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  a?.toLowerCase() === b?.toLowerCase();

const sameLog = (log: RawReceipt["logs"][number] | undefined, topics: Hex[] | null,
  dataHash: Hex | null) => !topics || (!!log && same(keccak256(log.data), dataHash) &&
  log.topics.length === topics.length && log.topics.every((topic, index) => same(topic, topics[index])));

export async function replayAttempt(attempt: Attempt): Promise<Replay> {
  try {
    const blockNumber = BigInt(attempt.blockNumber);
    const [chainId, tx, receipt, block, before, after, bookCode, tokenCode] = await Promise.all([
      publicClient.getChainId(),
      rpc.call<RawTx | null>("eth_getTransactionByHash", [attempt.hash]),
      rpc.call<RawReceipt | null>("eth_getTransactionReceipt", [attempt.hash]),
      publicClient.getBlock({ blockNumber }),
      publicClient.getBalance({ address: attempt.owner, blockNumber: blockNumber - 1n }),
      publicClient.getBalance({ address: attempt.owner, blockNumber }),
      publicClient.getBytecode({ address: config.book, blockNumber }),
      publicClient.getBytecode({ address: config.token, blockNumber }),
    ]);
    if (!tx || !receipt || !bookCode || !tokenCode) throw new Error("Transaction, receipt or code unavailable");
    const [tokenBefore, tokenAfter] = await Promise.all([
      publicClient.readContract({ address: config.token, abi: balanceAbi,
        functionName: "balanceOf", args: [attempt.owner], blockNumber: blockNumber - 1n }),
      publicClient.readContract({ address: config.token, abi: balanceAbi,
        functionName: "balanceOf", args: [attempt.owner], blockNumber }),
    ]);
    const event = receipt.logs.find((log) =>
      same(log.address, config.book) && same(log.topics[0], attempt.expectedEventTopic));
    const transfer = receipt.logs.find((log) =>
      same(log.address, config.token) && same(log.topics[0], attempt.expectedTransferTopic));
    const mismatch = chainId !== 688689 || !same(tx.hash, attempt.hash) ||
      !same(receipt.transactionHash, attempt.hash) || !same(block.hash, attempt.blockHash) ||
      !same(tx.blockHash, attempt.blockHash) || !same(receipt.blockHash, attempt.blockHash) ||
      Number(BigInt(receipt.status)) !== attempt.expectedStatus ||
      !same(tx.from, attempt.sender) || !same(tx.input.slice(0, 10), attempt.input) ||
      !same(tx.payer, attempt.payer) || tx.type !== "0x53" ||
      !same(keccak256(bookCode), BOOK_CODE_HASH) || !same(keccak256(tokenCode), TOKEN_CODE_HASH) ||
      !sameLog(event, attempt.expectedEventTopics, attempt.expectedEventDataHash) ||
      !sameLog(transfer, attempt.expectedTransferTopics, attempt.expectedTransferDataHash) ||
      (attempt.action === "book" && tokenBefore - tokenAfter !== 5_000_000n) ||
      (attempt.action === "cancel" && tokenAfter - tokenBefore !== 5_000_000n) ||
      before.toString() !== attempt.ownerProsBefore || after.toString() !== attempt.ownerProsAfter;
    const sender = await readSenderEvidence(attempt.sender, blockNumber, attempt.hash).catch(() => ({}));
    const feeWei = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice);
    const classifier = classifyTx({ receiptStatus: Number(BigInt(receipt.status)), txType: tx.type,
      payer: tx.payer, ...sender, gasUsed: BigInt(receipt.gasUsed),
      effectiveGasPrice: BigInt(receipt.effectiveGasPrice) });
    return { validity: mismatch ? "INVALID" : "VALID", classifier: classifier.classification,
      status: receipt.status, feeWei: feeWei.toString(), syncedBlock: Number(block.number),
      ownerBefore: before.toString(), ownerAfter: after.toString(),
      tokenBefore: tokenBefore.toString(), tokenAfter: tokenAfter.toString(),
      reason: mismatch ? "Recorded fixture differs from current chain data." :
        "Receipt, block, event and balances match." };
  } catch (error) {
    return { validity: "UNKNOWN", classifier: "UNKNOWN", status: "unknown", feeWei: null,
      ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null,
      reason: error instanceof Error ? error.message : "Chain read failed" };
  }
}

async function readSenderEvidence(sender: Address, blockNumber: bigint, hash: Hex) {
  const previous = blockNumber - 1n;
  const [senderBalanceBefore, senderBalanceAfter, senderNonceBefore, senderNonceAfter, block] =
    await Promise.all([
      publicClient.getBalance({ address: sender, blockNumber: previous }),
      publicClient.getBalance({ address: sender, blockNumber }),
      publicClient.getTransactionCount({ address: sender, blockNumber: previous }),
      publicClient.getTransactionCount({ address: sender, blockNumber }),
      rpc.call<{ transactions: Array<{ hash: Hex; to: Address | null }> }>(
        "eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, true]),
    ]);
  const otherTransactionsToSender = block.transactions.some((tx) =>
    !same(tx.hash, hash) && same(tx.to, sender));
  return { senderBalanceBefore, senderBalanceAfter,
    senderNonceBefore: BigInt(senderNonceBefore), senderNonceAfter: BigInt(senderNonceAfter),
    otherTransactionsToSender };
}

export async function replayBoundary(attempt: BoundaryAttempt): Promise<Replay> {
  try {
    const [tx, receipt, block] = await Promise.all([
      rpc.call<RawTx | null>("eth_getTransactionByHash", [attempt.hash]),
      rpc.call<RawReceipt | null>("eth_getTransactionReceipt", [attempt.hash]),
      publicClient.getBlock({ blockNumber: BigInt(attempt.blockNumber) }),
    ]);
    if (!tx || !receipt) throw new Error("Transaction or receipt unavailable");
    const mismatch = !same(tx.hash, attempt.hash) || !same(receipt.transactionHash, attempt.hash) ||
      !same(tx.blockHash, receipt.blockHash) || !same(block.hash, receipt.blockHash) ||
      Number(BigInt(receipt.status)) !== attempt.expectedStatus ||
      !same(tx.from, attempt.sender) || !same(tx.payer, attempt.payer) ||
      tx.type !== attempt.type || !same(tx.input.slice(0, 10), attempt.inputSelector);
    return { validity: mismatch ? "INVALID" : "VALID", classifier: "UNKNOWN",
      status: receipt.status, syncedBlock: Number(block.number),
      feeWei: (BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)).toString(),
      ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null,
      reason: mismatch ? "Recorded control differs from current chain." :
        "Transaction, receipt and canonical block match; owner balances not recorded." };
  } catch (error) {
    return { validity: "UNKNOWN", classifier: "UNKNOWN", status: "unknown", feeWei: null,
      ownerBefore: null, ownerAfter: null, tokenBefore: null, tokenAfter: null,
      reason: error instanceof Error ? error.message : "Chain read failed" };
  }
}

const balanceAbi = [{ type: "function", name: "balanceOf", stateMutability: "view",
  inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] }] as const;

const BOOK_CODE_HASH = "0x5874fd8ce0eb318244da2b9097dfaa65d1e4d821e0ec83f5a9026f3052d79083";
const TOKEN_CODE_HASH = "0x9776b6b50a9f524d97ea6cc7da0a14d00ea0d68669717794cebf10b851a6eb07";
interface RawTx {
  hash: Hex;
  blockHash: Hex;
  from: Address;
  input: Hex;
  payer?: Address;
  type: Hex;
}
interface RawReceipt {
  transactionHash: Hex;
  blockHash: Hex;
  status: Hex;
  gasUsed: Hex;
  effectiveGasPrice: Hex;
  logs: Array<{ address: Address; topics: Hex[]; data: Hex }>;
}
