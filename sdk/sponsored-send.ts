import { keccak256, type Address, type Hex, type LocalAccount } from "viem";
import { buildEvidence, type TxEvidence } from "./evidence.js";
import { quoteFees } from "./fees.js";
import { JsonRpcClient } from "./rpc.js";
import {
  assertPreflightFresh,
  preflight,
  type PreflightInput,
  type PreflightResult,
} from "./preflight.js";
import { serialize53Signed, sign53 } from "./tx53.js";

export interface LiveSendResult {
  hash: Hex;
  evidence: TxEvidence;
  preflight?: PreflightResult;
}

export interface LiveTransactionOptions {
  rpc: JsonRpcClient;
  chainId: number;
  gasPriceCap: bigint;
  receiptTimeoutMs?: number;
  sponsorGasLimitCap?: bigint;
  waitForReceipt?: boolean;
}

async function gasPrice(rpc: JsonRpcClient, cap: bigint): Promise<bigint> {
  return (await quoteFees(rpc, cap)).maxFeePerGas;
}

async function nextNonce(
  rpc: JsonRpcClient,
  account: LocalAccount,
): Promise<bigint> {
  return BigInt(
    await rpc.call<Hex>("eth_getTransactionCount", [
      account.address,
      "pending",
    ]),
  );
}

function supportedNonce(nonce: bigint): number {
  if (nonce > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("NonceOutsideSupportedRange");
  }
  return Number(nonce);
}

async function waitForReceipt(
  rpc: JsonRpcClient,
  hash: Hex,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = await rpc.call<unknown | null>(
      "eth_getTransactionReceipt",
      [hash],
    );
    if (receipt) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`ReceiptTimeout:${hash}`);
}

async function sendSignedRaw(
  options: LiveTransactionOptions,
  raw: Hex,
  account: LocalAccount,
  nonce: bigint,
  preflightResult?: PreflightResult,
): Promise<LiveSendResult> {
  const expectedHash = keccak256(raw);
  const sendResult = await options.rpc.sendRaw(
    raw,
    expectedHash,
    account.address,
    nonce,
  );
  const hash = typeof sendResult === "string" ? sendResult : sendResult.hash;
  if (options.waitForReceipt !== false) {
    await waitForReceipt(options.rpc, hash, options.receiptTimeoutMs ?? 90_000);
  }
  const evidence = await buildEvidence(options.rpc, hash, preflightResult);
  return {
    hash,
    evidence,
    ...(preflightResult ? { preflight: preflightResult } : {}),
  };
}

export async function sendSelfTransaction(
  options: LiveTransactionOptions,
  account: LocalAccount,
  to: Address,
  data: Hex,
  value = 0n,
): Promise<LiveSendResult> {
  const [nonce, maxFeePerGas] = await Promise.all([
    nextNonce(options.rpc, account),
    gasPrice(options.rpc, options.gasPriceCap),
  ]);
  const estimate = BigInt(
    await options.rpc.call<Hex>("eth_estimateGas", [
      {
        from: account.address,
        to,
        data,
        value: `0x${value.toString(16)}`,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
        maxPriorityFeePerGas: "0x0",
      },
    ]),
  );
  const gasLimit = (estimate * 6n + 4n) / 5n;
  const raw = await account.signTransaction({
    type: "eip1559",
    chainId: options.chainId,
    nonce: supportedNonce(nonce),
    to,
    data,
    value,
    gas: gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: 0n,
  });
  return sendSignedRaw(options, raw, account, nonce);
}

export async function sendSponsoredTransaction(
  options: LiveTransactionOptions,
  account: LocalAccount,
  payer: Address,
  payerData: Hex,
  to: Address,
  data: Hex,
  value = 0n,
): Promise<LiveSendResult> {
  const [nonce, maxFeePerGas] = await Promise.all([
    nextNonce(options.rpc, account),
    gasPrice(options.rpc, options.gasPriceCap),
  ]);
  const preflightInput: PreflightInput = {
    from: account.address,
    to,
    data,
    value,
    chainId: BigInt(options.chainId),
    nonce,
    gasCeiling: options.sponsorGasLimitCap ?? 10_000_000n,
    ...(options.sponsorGasLimitCap === undefined
      ? {}
      : { sponsorGasLimitCap: options.sponsorGasLimitCap }),
    maxFeePerGas,
    maxFeeCap: options.gasPriceCap,
    priorityFeePerGas: 0n,
    payer,
    payerData,
  };
  const preview = await preflight(options.rpc, preflightInput);
  if (preview.decision === "BLOCK") {
    throw Object.assign(new Error("PreflightBlocked"), { preflight: preview });
  }

  const finalTx = {
    gasLimit: preview.gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: 0n,
  };
  assertPreflightFresh(preview, finalTx);
  const signed = await sign53(
    {
      chainId: BigInt(options.chainId),
      nonce,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas,
      gasLimit: preview.gasLimit,
      to,
      value,
      data,
      accessList: [],
      payer,
      payerData,
    },
    account,
  );
  const raw = serialize53Signed(signed);
  return sendSignedRaw(options, raw, account, nonce, preview);
}

export async function sendSponsoredUnchecked(
  options: LiveTransactionOptions,
  account: LocalAccount,
  payer: Address,
  payerData: Hex,
  to: Address,
  data: Hex,
  gasLimit: bigint,
): Promise<LiveSendResult> {
  const [nonce, maxFeePerGas] = await Promise.all([
    nextNonce(options.rpc, account),
    gasPrice(options.rpc, options.gasPriceCap),
  ]);
  const signed = await sign53(
    {
      chainId: BigInt(options.chainId),
      nonce,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas,
      gasLimit,
      to,
      value: 0n,
      data,
      accessList: [],
      payer,
      payerData,
    },
    account,
  );
  return sendSignedRaw(options, serialize53Signed(signed), account, nonce);
}

export async function sendActivationTransfer(
  options: LiveTransactionOptions,
  relay: LocalAccount,
  customer: Address,
): Promise<LiveSendResult> {
  return sendSelfTransaction(options, relay, customer, "0x", 1n);
}
