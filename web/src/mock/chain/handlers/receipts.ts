import { keccak256, encodeAbiParameters, type Hex } from "viem";
import { config } from "../../../config";
import { FakeChainTransactions } from "./transactions";
import { effectiveGasPrice, gasUsed, hex, zero } from "../state";
import type { FakeTx } from "../state";

export class FakeChainReceipts extends FakeChainTransactions {
  getBlock(params: unknown[]): Record<string, unknown> {
    const tag = String(params[0]);
    const number = tag === "latest" ? this.blockNumber : BigInt(tag);
    const txs = [...this.transactions.values()].filter(
      (tx) => tx.blockNumber === number,
    );
    return {
      number: hex(number),
      hash: this.blockHash(number),
      parentHash: this.blockHash(number - 1n),
      timestamp: hex(this.timestamp - (this.blockNumber - number) * 2n),
      baseFeePerGas: hex(1_000_000_000n),
      gasLimit: hex(30_000_000n),
      gasUsed: hex(BigInt(txs.length) * gasUsed),
      sha3Uncles: keccak256("0x"),
      miner: zero,
      stateRoot: keccak256("0x01"),
      transactionsRoot: keccak256("0x02"),
      receiptsRoot: keccak256("0x03"),
      logsBloom: `0x${"00".repeat(256)}`,
      difficulty: "0x0",
      extraData: "0x",
      mixHash: keccak256("0x04"),
      nonce: "0x0000000000000000",
      size: "0x100",
      transactions: params[1]
        ? txs.map((tx) => this.rpcTransaction(tx))
        : txs.map((tx) => tx.hash),
    };
  }

  transaction(hash: string): Record<string, unknown> | null {
    const tx = this.transactions.get(hash.toLowerCase());
    return tx ? this.rpcTransaction(tx) : null;
  }

  receipt(hash: string): Record<string, unknown> | null {
    if (this.faults.timeoutReceipt) return null;
    const tx = this.transactions.get(hash.toLowerCase());
    if (!tx) return null;
    return {
      transactionHash: tx.hash,
      blockNumber: hex(tx.blockNumber),
      blockHash: this.blockHash(tx.blockNumber),
      transactionIndex: "0x0",
      status: tx.status === 1 ? "0x1" : "0x0",
      gasUsed: hex(gasUsed),
      effectiveGasPrice: hex(effectiveGasPrice),
      logs: tx.logs,
    };
  }

  logs(filter: Record<string, unknown>): FakeTx["logs"] {
    const from = BigInt(String(filter.fromBlock ?? "0x0"));
    const to = BigInt(String(filter.toBlock ?? hex(this.blockNumber)));
    const address = String(filter.address ?? "").toLowerCase();
    return [...this.transactions.values()]
      .filter((tx) => tx.blockNumber >= from && tx.blockNumber <= to)
      .flatMap((tx) => tx.logs)
      .filter((log) => !address || log.address.toLowerCase() === address);
  }

  private blockHash(number: bigint): Hex {
    return keccak256(encodeAbiParameters([{ type: "uint256" }], [number]));
  }

  private rpcTransaction(tx: FakeTx): Record<string, unknown> {
    return {
      hash: tx.hash,
      blockNumber: hex(tx.blockNumber),
      blockHash: this.blockHash(tx.blockNumber),
      transactionIndex: "0x0",
      type: "0x53",
      chainId: hex(BigInt(config.chainId)),
      from: tx.from,
      to: tx.to,
      payer: tx.payer,
      nonce: hex(tx.nonce),
      input: tx.data,
      data: tx.data,
      gas: hex(200_000n),
      maxFeePerGas: hex(2_000_000_000n),
      maxPriorityFeePerGas: "0x0",
    };
  }
}
