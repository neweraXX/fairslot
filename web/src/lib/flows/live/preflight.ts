import type { Address, Hex } from "viem";
import type { BookingInput } from "../types";
import { config } from "../../../config";
import { rpc } from "../../chain";
import { preflight, type PreflightInput } from "@sdk/preflight";
import { quoteFees } from "@sdk/fees";
import { transactionOptions } from "./shared";

export async function preparePreflight(
  to: Address,
  data: Hex,
  key: BookingInput["sessionKey"],
): Promise<void> {
  // Voucher fields are determined after the relay responds; sendBookAction preflights the final tx.
  if (config.voucherSponsor) return;
  const [nonce, fees] = await Promise.all([
    rpc.call<Hex>("eth_getTransactionCount", [key.address, "pending"]),
    quoteFees(rpc, transactionOptions.gasPriceCap),
  ]);
  const input: PreflightInput = {
    from: key.address,
    to,
    data,
    value: 0n,
    chainId: BigInt(config.chainId),
    nonce: BigInt(nonce),
    gasCeiling: transactionOptions.sponsorGasLimitCap,
    sponsorGasLimitCap: transactionOptions.sponsorGasLimitCap,
    maxFeePerGas: fees.maxFeePerGas,
    maxFeeCap: transactionOptions.gasPriceCap,
    priorityFeePerGas: 0n,
    payer: config.customerSponsor,
    payerData: "0x",
  };
  const result = await preflight(rpc, input);
  if (result.decision !== "SEND") {
    throw new Error(`PreflightBlocked:${result.reasons.join(",")}`);
  }
}
