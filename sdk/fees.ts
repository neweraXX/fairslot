import type { Hex } from "viem";
import type { JsonRpcClient } from "./rpc.js";

/**
 * Fee policy for Pharos Atlantic.
 *
 * A sponsor reserves `gasLimit * maxFeePerGas` from its quota and does not refund
 * the unused part. On Atlantic, `eth_gasPrice` suggests 10 gwei while the block
 * base fee is 1 gwei, so the naive choice reserves about 10x more quota than the
 * transaction can ever be charged. We use `2 * baseFee` (EIP-1559 headroom for one
 * full block of base-fee growth) with zero priority fee, never above `cap`.
 */
export interface FeeQuote {
  baseFeePerGas: bigint;
  maxFeePerGas: bigint;
  /** What `eth_gasPrice` suggested at the same moment, kept for comparison. */
  rpcSuggestedGasPrice: bigint;
}

export function maxFeeFromBaseFee(baseFeePerGas: bigint, cap: bigint): bigint {
  if (baseFeePerGas <= 0n) {
    throw new Error("BaseFeeUnavailable");
  }
  if (baseFeePerGas > cap) {
    throw new Error(`BaseFeeAboveCap:${baseFeePerGas}:${cap}`);
  }
  const doubled = baseFeePerGas * 2n;
  return doubled > cap ? cap : doubled;
}

export async function quoteFees(rpc: JsonRpcClient, cap: bigint): Promise<FeeQuote> {
  const [block, suggested] = await Promise.all([
    rpc.call<{ baseFeePerGas?: Hex }>("eth_getBlockByNumber", ["latest", false]),
    rpc.call<Hex>("eth_gasPrice"),
  ]);
  const baseFeePerGas = BigInt(block.baseFeePerGas ?? "0x0");
  return {
    baseFeePerGas,
    maxFeePerGas: maxFeeFromBaseFee(baseFeePerGas, cap),
    rpcSuggestedGasPrice: BigInt(suggested),
  };
}
