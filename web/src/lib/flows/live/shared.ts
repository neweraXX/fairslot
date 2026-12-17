import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex, type LocalAccount } from "viem";
import { chooseSponsor } from "@sdk/sponsor-select";
import { sendVoucherTransaction } from "@sdk/voucher-send";
import { sendSponsoredTransaction } from "@sdk/sponsored-send";
import { config } from "../../../config";
import { rpc } from "../../chain";
import { requestVoucher } from "../../relay";

export const zeroBytes32 = `0x${"00".repeat(32)}` as Hex;
export const transactionOptions = {
  rpc,
  chainId: config.chainId,
  gasPriceCap: 30_000_000_000n,
  sponsorGasLimitCap: 10_000_000n,
  waitForReceipt: false,
};

const gasCapAbi = parseAbi(["function gasCap(bytes4) view returns (uint64)"]);
const bookDenials = new Set([
  "ZeroAddress", "BadOffer", "OfferExpired", "OfferIsRevoked", "SlotTaken",
  "NotExecutor", "NotOwner", "IntentExpired", "BadSignature", "NonceUsed",
  "WrongState", "TooLate", "TooEarly", "AlreadyRated", "InsufficientBalance",
  "FeeOnTransferUnsupported", "NotTreasury", "BadAction", "BadStars",
  "InsufficientAllowance",
]);

export async function sendBookAction(
  account: LocalAccount, data: Hex, action: "book" | "cancel" | "rate" = "book",
): Promise<Hex> {
  const targeted = () => sendSponsoredTransaction(
    transactionOptions, account, config.customerSponsor, "0x", config.book, data,
  ).then((sent) => sent.hash);
  if (!config.voucherSponsor) return targeted();
  const choice = await chooseSponsor({ rpc, registry: config.sponsorRegistry,
    targetedSponsor: config.customerSponsor, voucherSponsor: config.voucherSponsor,
    minHeadroomWei: config.sponsorMinHeadroomWei, action });
  if (choice.kind !== "voucher" || choice.maxGasPrice === undefined) return targeted();
  const selector = data.slice(0, 10) as Hex;
  let voucher;
  let nonce: bigint;
  let gasCap: bigint;
  try {
    const capData = encodeFunctionData({ abi: gasCapAbi, functionName: "gasCap", args: [selector] });
    const [nonceHex, capHex] = await Promise.all([
      rpc.call<Hex>("eth_getTransactionCount", [account.address, "pending"]),
      rpc.call<Hex>("eth_call", [{ to: choice.sponsor, data: capData }, "latest"]),
    ]);
    nonce = BigInt(nonceHex);
    gasCap = decodeFunctionResult({ abi: gasCapAbi, functionName: "gasCap", data: capHex });
    if (gasCap === 0n) return targeted();
    voucher = await requestVoucher({ k: account.address, txNonce: nonce,
      to: config.book, data, gasLimit: gasCap, maxFeePerGas: choice.maxGasPrice });
  } catch { return targeted(); }
  if ("denied" in voucher) {
    if (bookDenials.has(voucher.denied)) throw new Error(voucher.denied);
    return targeted();
  }
  // The relay must not change the sponsor or price selected against Registry state.
  if (voucher.sponsor.toLowerCase() !== choice.sponsor.toLowerCase() ||
    voucher.maxFeePerGas !== choice.maxGasPrice || voucher.gasLimit > gasCap) {
    return targeted();
  }
  return sendVoucherTransaction({ rpc, chainId: config.chainId, account,
    nonce, sponsor: choice.sponsor, to: config.book, data,
    sig: voucher.sig, gasLimit: voucher.gasLimit,
    maxFeePerGas: voucher.maxFeePerGas });
}

export function splitSignature(signature: Hex) {
  const bytes = signature.slice(2);
  let v = Number.parseInt(bytes.slice(128, 130), 16);
  if (v < 27) v += 27;
  return {
    v,
    r: `0x${bytes.slice(0, 64)}` as Hex,
    s: `0x${bytes.slice(64, 128)}` as Hex,
  };
}

export function randomNonce(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const values = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return BigInt(`0x${values.join("")}`);
}
