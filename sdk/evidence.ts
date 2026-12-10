import { keccak256, type Address, type Hex } from "viem";
import { classifyTx, type Classification } from "./classify.js";
import { JsonRpcClient } from "./rpc.js";

export interface TxEvidence {
  hash: Hex;
  blockNumber: string;
  blockHash: Hex;
  type: string;
  status: number;
  from: Address;
  to: Address | null;
  payer: Address | null;
  gasUsed: string;
  gasLimit: string;
  effectiveGasPrice: string;
  feeWei: string;
  quotaReservedWei: string;
  senderBalanceBefore: string | null;
  senderBalanceAfter: string | null;
  codeHash: Hex | null;
  classifier: Classification;
  classifierReason: string;
  preflight?: unknown;
}

interface RpcTransaction {
  hash: Hex;
  blockNumber: Hex | null;
  blockHash: Hex | null;
  type: Hex;
  from: Address;
  to: Address | null;
  payer?: Address;
  gas: Hex;
  maxFeePerGas?: Hex;
  gasPrice?: Hex;
}

interface RpcReceipt {
  blockNumber: Hex;
  blockHash: Hex;
  status: Hex;
  gasUsed: Hex;
  effectiveGasPrice?: Hex;
}

function optionalBigInt(value: Hex | undefined): bigint | null {
  return value === undefined ? null : BigInt(value);
}

export function makeEvidence(
  values: Omit<TxEvidence, "feeWei" | "quotaReservedWei"> & {
    maxFeePerGas: bigint;
  },
): TxEvidence {
  const gasUsed = BigInt(values.gasUsed);
  const effectiveGasPrice = BigInt(values.effectiveGasPrice);
  const { maxFeePerGas, ...evidence } = values;

  return {
    ...evidence,
    feeWei: (gasUsed * effectiveGasPrice).toString(),
    quotaReservedWei: (BigInt(values.gasLimit) * maxFeePerGas).toString(),
  };
}

export async function buildEvidence(
  rpc: JsonRpcClient,
  hash: Hex,
  preflight?: unknown,
): Promise<TxEvidence> {
  const [transaction, receipt] = await Promise.all([
    rpc.call<RpcTransaction | null>("eth_getTransactionByHash", [hash]),
    rpc.call<RpcReceipt | null>("eth_getTransactionReceipt", [hash]),
  ]);

  if (
    !transaction ||
    !receipt ||
    !transaction.blockNumber ||
    !transaction.blockHash
  ) {
    throw new Error("TransactionNotMined");
  }

  const blockNumber = BigInt(receipt.blockNumber);
  const previousBlock = blockNumber > 0n ? blockNumber - 1n : blockNumber;
  const blockBeforeTag = `0x${previousBlock.toString(16)}` as Hex;
  const blockAfterTag = `0x${blockNumber.toString(16)}` as Hex;
  const feePerGas = receipt.effectiveGasPrice ?? transaction.gasPrice ?? "0x0";
  const status = Number(BigInt(receipt.status));
  const maxFeePerGas = optionalBigInt(transaction.maxFeePerGas) ?? 0n;

  let senderBalanceBefore: bigint | null = null;
  let senderBalanceAfter: bigint | null = null;
  try {
    const [before, after] = await Promise.all([
      rpc.call<Hex>("eth_getBalance", [transaction.from, blockBeforeTag]),
      rpc.call<Hex>("eth_getBalance", [transaction.from, blockAfterTag]),
    ]);
    senderBalanceBefore = BigInt(before);
    senderBalanceAfter = BigInt(after);
  } catch {
    // Missing archive-state support is evidence uncertainty, not permission to infer.
  }

  let codeHash: Hex | null = null;
  if (transaction.to) {
    try {
      const code = await rpc.call<Hex>("eth_getCode", [
        transaction.to,
        blockAfterTag,
      ]);
      codeHash = keccak256(code);
    } catch {
      codeHash = null;
    }
  }

  const fee = BigInt(receipt.gasUsed) * BigInt(feePerGas);
  const result = classifyTx({
    receiptStatus: status,
    gasUsed: BigInt(receipt.gasUsed),
    effectiveGasPrice: BigInt(feePerGas),
    payer: transaction.payer ?? null,
    ...(senderBalanceBefore === null ? {} : { senderBalanceBefore }),
    ...(senderBalanceAfter === null ? {} : { senderBalanceAfter }),
  });

  const base = {
    hash,
    blockNumber: blockNumber.toString(),
    blockHash: receipt.blockHash,
    type: transaction.type,
    status,
    from: transaction.from,
    to: transaction.to,
    payer: transaction.payer ?? null,
    gasUsed: BigInt(receipt.gasUsed).toString(),
    gasLimit: BigInt(transaction.gas).toString(),
    effectiveGasPrice: BigInt(feePerGas).toString(),
    senderBalanceBefore: senderBalanceBefore?.toString() ?? null,
    senderBalanceAfter: senderBalanceAfter?.toString() ?? null,
    codeHash,
    classifier: result.classification,
    classifierReason: result.reason,
    ...(preflight === undefined ? {} : { preflight }),
  };

  return {
    ...base,
    feeWei: fee.toString(),
    quotaReservedWei: (BigInt(transaction.gas) * maxFeePerGas).toString(),
  };
}
