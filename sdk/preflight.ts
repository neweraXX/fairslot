import { encodeAbiParameters, type Address, type Hex } from "viem";
import { JsonRpcClient } from "./rpc.js";

export interface PaymentCall {
  to: Address;
  value: bigint;
  data: Hex;
}

export interface PreflightInput {
  from: Address;
  to: Address;
  data: Hex;
  value: bigint;
  chainId: bigint;
  nonce: bigint;
  gasCeiling: bigint;
  sponsorGasLimitCap?: bigint;
  maxFeePerGas: bigint;
  maxFeeCap: bigint;
  priorityFeePerGas: bigint;
  payer: Address;
  payerData: Hex;
  calls?: readonly PaymentCall[];
}

export interface PreflightResult {
  decision: "SEND" | "BLOCK";
  reasons: string[];
  gasLimit: bigint;
  maxFeePerGas: bigint;
  quotaReservedWei: bigint;
  estimatedGas: bigint | null;
  kit120GasLimit: bigint | null;
  gasBufferReason: string;
  input: PreflightInput;
}

export const PAYMENT_CONTEXT_ABI = [
  {
    type: "tuple",
    components: [
      { name: "chainId", type: "uint256" },
      { name: "sender", type: "address" },
      { name: "nonce", type: "uint64" },
      { name: "gasLimit", type: "uint64" },
      { name: "maxFeePerGas", type: "uint256" },
      { name: "effectivePriorityFeePerGas", type: "uint256" },
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
        ],
      },
      { name: "payerData", type: "bytes" },
    ],
  },
] as const;

const willPaySelector = "0x1e0cf379";
const gasBufferNumerator = 6n;
const gasBufferDenominator = 5n;
const gasBufferReason =
  "Uses the starter kit 20% margin until per-method FairSlot gas has been measured.";

function quantity(value: bigint): Hex {
  return `0x${value.toString(16)}` as Hex;
}

function bufferedGasLimit(estimate: bigint): bigint {
  return (
    (estimate * gasBufferNumerator + gasBufferDenominator - 1n) /
    gasBufferDenominator
  );
}

function kitGasLimit(estimate: bigint): bigint {
  return bufferedGasLimit(estimate);
}

async function checkSender(
  rpc: JsonRpcClient,
  address: Address,
): Promise<boolean> {
  const [balance, nonce] = await Promise.all([
    rpc.call<Hex>("eth_getBalance", [address, "latest"]),
    rpc.call<Hex>("eth_getTransactionCount", [address, "latest"]),
  ]);
  return BigInt(balance) > 0n || BigInt(nonce) > 0n;
}

async function estimateAppGas(
  rpc: JsonRpcClient,
  input: PreflightInput,
): Promise<bigint> {
  const tx = {
    from: input.from,
    to: input.to,
    data: input.data,
    value: quantity(input.value),
    gas: quantity(input.gasCeiling),
    maxFeePerGas: quantity(input.maxFeePerGas),
    maxPriorityFeePerGas: quantity(input.priorityFeePerGas),
    payer: input.payer,
    payerData: input.payerData,
  };

  await rpc.call("eth_call", [
    tx,
    "latest",
  ]);

  return BigInt(await rpc.call<Hex>("eth_estimateGas", [tx]));
}

function encodePaymentContext(input: PreflightInput, gasLimit: bigint): Hex {
  const expectedCall = { to: input.to, value: input.value, data: input.data };
  const calls = [expectedCall];
  if (input.calls && (input.calls.length !== 1 ||
      input.calls[0]?.to.toLowerCase() !== expectedCall.to.toLowerCase() ||
      input.calls[0]?.value !== expectedCall.value ||
      input.calls[0]?.data.toLowerCase() !== expectedCall.data.toLowerCase())) {
    throw new Error("PaymentCallsMismatch");
  }
  const context = encodeAbiParameters(PAYMENT_CONTEXT_ABI, [
    {
      chainId: input.chainId,
      sender: input.from,
      nonce: input.nonce,
      gasLimit,
      maxFeePerGas: input.maxFeePerGas,
      effectivePriorityFeePerGas: input.priorityFeePerGas,
      calls,
      payerData: input.payerData,
    },
  ]);

  return `${willPaySelector}${context.slice(2)}` as Hex;
}

async function checkSponsor(
  rpc: JsonRpcClient,
  input: PreflightInput,
  gasLimit: bigint,
): Promise<boolean> {
  const data = encodePaymentContext(input, gasLimit);
  const result = await rpc.call<Hex>("eth_call", [
    { from: input.from, to: input.payer, data, gas: quantity(gasLimit),
      maxFeePerGas: quantity(input.maxFeePerGas),
      maxPriorityFeePerGas: quantity(input.priorityFeePerGas) },
    "latest",
  ]);
  return /^0x0{63}1$/i.test(result);
}

export function assertPreflightFresh(
  result: PreflightResult,
  finalTx: { gasLimit: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): void {
  if (result.decision !== "SEND" || result.gasLimit !== finalTx.gasLimit ||
      result.maxFeePerGas !== finalTx.maxFeePerGas ||
      result.input.priorityFeePerGas !== finalTx.maxPriorityFeePerGas) {
    throw new Error("PreflightStale");
  }
}

export async function preflight(
  rpc: JsonRpcClient,
  input: PreflightInput,
): Promise<PreflightResult> {
  const reasons: string[] = [];
  let senderExists = false;
  try {
    senderExists = await checkSender(rpc, input.from);
  } catch (error) {
    reasons.push(`SenderStateUnavailable:${errorMessage(error)}`);
  }
  if (!senderExists) {
    reasons.push("SenderAccountNotActivated");
  }
  if (input.maxFeePerGas > input.maxFeeCap) {
    reasons.push("MaxFeeAboveCap");
  }

  let estimatedGas: bigint | null = null;
  let gasLimit = 0n;
  try {
    estimatedGas = await estimateAppGas(rpc, input);
    gasLimit = bufferedGasLimit(estimatedGas);
    if (
      input.sponsorGasLimitCap !== undefined &&
      gasLimit > input.sponsorGasLimitCap
    ) {
      reasons.push("GasLimitAboveSponsorCap");
    }
    if (gasLimit > input.gasCeiling) {
      reasons.push("GasLimitAboveCeiling");
      gasLimit = input.gasCeiling;
    }
  } catch (error) {
    reasons.push(`AppCallOrEstimateFailed:${errorMessage(error)}`);
  }

  try {
    const accepted = await checkSponsor(rpc, input, gasLimit);
    if (!accepted) {
      reasons.push("SponsorWillPayFalse");
    }
  } catch (error) {
    reasons.push(`SponsorWillPayFailed:${errorMessage(error)}`);
  }

  return {
    decision: reasons.length === 0 ? "SEND" : "BLOCK",
    reasons,
    gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    quotaReservedWei: gasLimit * input.maxFeePerGas,
    estimatedGas,
    kit120GasLimit: estimatedGas === null ? null : kitGasLimit(estimatedGas),
    gasBufferReason,
    input,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown";
}
