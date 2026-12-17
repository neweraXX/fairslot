import { encodeAbiParameters, keccak256, type Address, type Hex, type LocalAccount } from "viem";
import { PAYMENT_CONTEXT_ABI } from "./preflight.js";
import { JsonRpcClient } from "./rpc.js";
import { serialize53Signed, sign53 } from "./tx53.js";
import { payerDataFromSig } from "./voucher.js";

export interface VoucherSendInput {
  rpc: JsonRpcClient;
  chainId: number;
  account: LocalAccount;
  nonce: bigint;
  sponsor: Address;
  to: Address;
  data: Hex;
  sig: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
}

const quantity = (n: bigint): Hex => `0x${n.toString(16)}`;

/** A false or malformed willPay response must never reach eth_sendRawTransaction. */
export async function sendVoucherTransaction(input: VoucherSendInput): Promise<Hex> {
  const payerData = payerDataFromSig(input.sig);
  if (input.nonce < 0n || input.nonce > (1n << 64n) - 1n ||
    input.gasLimit <= 0n || input.gasLimit > (1n << 64n) - 1n || input.maxFeePerGas <= 0n) {
    throw new Error("InvalidVoucherTransactionFields");
  }
  const tx = {
    chainId: BigInt(input.chainId), nonce: input.nonce, maxPriorityFeePerGas: 0n,
    maxFeePerGas: input.maxFeePerGas, gasLimit: input.gasLimit,
    to: input.to, value: 0n, data: input.data, accessList: [],
    payer: input.sponsor, payerData,
  } as const;
  const raw = serialize53Signed(await sign53(tx, input.account));
  const context = encodeAbiParameters(PAYMENT_CONTEXT_ABI, [{
    chainId: tx.chainId, sender: input.account.address, nonce: tx.nonce,
    gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas,
    effectivePriorityFeePerGas: 0n,
    calls: [{ to: input.to, value: 0n, data: input.data }], payerData,
  }]);
  const response = await input.rpc.call<Hex>("eth_call", [{
    from: input.account.address, to: input.sponsor,
    data: `0x1e0cf379${context.slice(2)}`,
    gas: quantity(input.gasLimit), maxFeePerGas: quantity(input.maxFeePerGas),
    maxPriorityFeePerGas: "0x0",
  }, "latest"]);
  if (!/^0x0{63}1$/i.test(response)) {
    throw new Error("PreflightBlocked:VoucherSponsorWillPayFalse");
  }
  // Recheck nonce just before broadcast. A different pending tx invalidates the voucher.
  const currentNonce = BigInt(await input.rpc.call<Hex>("eth_getTransactionCount", [input.account.address, "pending"]));
  if (currentNonce !== input.nonce) throw new Error("VoucherNonceChanged");
  const hash = keccak256(raw);
  const sent = await input.rpc.sendRaw(raw, hash, input.account.address, input.nonce);
  return typeof sent === "string" ? sent : sent.hash;
}
